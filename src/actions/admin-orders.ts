"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { requireAdminArea } from "@/lib/admin-guard";
import { actorLabel, notifyOrderCancelled, notifyOrderUpdated, type CustomerEmail } from "@/lib/notifications";
import { CANCELLABLE_STATUSES } from "@/lib/order-status";
import { ORDER_STAGES, type StageKey } from "@/lib/order-stages";
import { changeOrderStage, markEventEmailed, recordAdvance, removeAdvance, resendStageEmail } from "@/lib/order-flow";
import { formatTaka } from "@/lib/money";
import { afterStockChanged, changeStock, type StockChange } from "@/lib/stock";
import { fail, guarded, OK, UserError, type Result } from "@/lib/action-errors";

/**
 * Order actions. Each one answers { ok, error }: the order page shows the reason in words when
 * something can't be done (an order that has already moved on, say) instead of silently doing
 * nothing. Status moves are "claims" — one atomic UPDATE that only succeeds from the status the
 * admin was looking at — so two clicks, or two admins, can't both win and (for cancel/refund)
 * restock twice, or (for a stage move) email the customer twice. Moving an order between stages and
 * recording an advance live in src/lib/order-flow.ts; the actions here check who is asking, call
 * it, and refresh the pages.
 */

async function requireAdmin() {
  return requireAdminArea("orders");
}

function refresh(orderId: string) {
  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/admin/orders");
  revalidatePath("/admin/finance", "layout");
}

const STAGE_KEYS = ORDER_STAGES.map((s) => s.key) as readonly string[];

export type StageResult = Result & { email?: CustomerEmail; to?: StageKey };

/**
 * Puts the order at any of its four stages — Placed, Shipped, Out for delivery, Paid — forwards or
 * back. The customer is emailed about the new stage unless `emailCustomer` is false (the screen
 * ticks it by default). Shipped and Out for delivery carry the courier and tracking reference.
 */
export async function setOrderStage(
  orderId: string,
  stage: string,
  options: { courier?: string; trackingRef?: string; emailCustomer: boolean },
): Promise<StageResult> {
  return guarded("setOrderStage", async () => {
    const admin = await requireAdmin();
    if (!STAGE_KEYS.includes(stage)) return fail("Pick one of the stages: Placed, Shipped, Out for delivery or Paid.");
    const change = await changeOrderStage(orderId, stage as StageKey, admin, {
      courier: typeof options.courier === "string" ? options.courier.slice(0, 80) : undefined,
      trackingRef: typeof options.trackingRef === "string" ? options.trackingRef.slice(0, 120) : undefined,
      emailCustomer: options.emailCustomer === true,
    });
    refresh(orderId);
    return { ok: true, error: "", email: change.email, to: change.to };
  });
}

/** Emails the customer the message for the stage the order is at, again (for one that never went out, or failed). Nothing else changes. */
export async function resendOrderStageEmail(orderId: string): Promise<Result & { email?: CustomerEmail }> {
  return guarded("resendOrderStageEmail", async () => {
    const admin = await requireAdmin();
    const done = await resendStageEmail(orderId, admin);
    refresh(orderId);
    return { ok: true, error: "", email: done.email };
  });
}

/** Records the advance a customer paid (or changes one already recorded). The order keeps its stage. */
export async function recordOrderAdvance(
  orderId: string,
  input: { amount: number; method: string; note: string; emailCustomer: boolean },
): Promise<Result & { email?: CustomerEmail }> {
  return guarded("recordOrderAdvance", async () => {
    const admin = await requireAdmin();
    const method = (["CASH", "BKASH", "BANK", "CARD", "OTHER"] as const).find((m) => m === input.method) ?? null;
    const done = await recordAdvance(
      orderId,
      { amount: Number(input.amount), method, note: String(input.note ?? ""), emailCustomer: input.emailCustomer === true },
      admin,
    );
    refresh(orderId);
    return { ok: true, error: "", email: done.email };
  });
}

/** Takes a recorded advance off the order. */
export async function removeOrderAdvance(orderId: string): Promise<Result> {
  return guarded("removeOrderAdvance", async () => {
    const admin = await requireAdmin();
    const { removed } = await removeAdvance(orderId, admin);
    await notifyOrderUpdated(orderId, `Advance of ${formatTaka(removed)} removed`, admin);
    refresh(orderId);
    return OK;
  });
}

/** Puts the items of an order back on the shelf. Preorder lines never took stock, and lines with no variant link never did either. */
async function restockItems(
  tx: Prisma.TransactionClient,
  order: { id: string; number: string; items: { variantId: string | null; qty: number; isPreorder: boolean }[] },
  note: string,
  actorEmail: string,
  changes: StockChange[],
) {
  for (const item of order.items) {
    if (!item.isPreorder && item.variantId) {
      changes.push(await changeStock(tx, { variantId: item.variantId, delta: item.qty, reason: "ORDER_RESTORED", orderId: order.id, orderNumber: order.number, note, actorEmail }));
    }
  }
}

/**
 * Cancels an order that hasn't shipped yet (still Placed): it becomes CANCELLED, its stock goes back,
 * and the customer is emailed the confirmation (with the receipt, which now reads Cancelled). This
 * is the button for "the customer asked to cancel" — and for cancelling on the team's own initiative.
 */
export async function cancelOrder(orderId: string): Promise<Result> {
  return guarded("cancelOrder", async () => {
    const admin = await requireAdmin();
    const changes: StockChange[] = [];
    let cancelled = false;
    let eventId = "";
    await db.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } });
      if (!order) throw new UserError("That order no longer exists.");

      // Atomic claim, so two clicks (or a click racing a move to Shipped) can't both win and
      // restock twice. An order that's already shipped, paid, refunded or cancelled isn't claimed.
      const claimed = await tx.order.updateMany({
        where: { id: orderId, status: { in: [...CANCELLABLE_STATUSES] } },
        // Money that was actually received has to go back; an unpaid cash-on-delivery order has none.
        data: { status: "CANCELLED", ...(order.paymentStatus === "PAID" ? { paymentStatus: "REFUNDED" } : {}) },
      });
      if (claimed.count === 0) throw new UserError("This order can only be cancelled before it ships — it has already moved on. Use Refund instead.");
      cancelled = true;
      await restockItems(tx, order, "Order cancelled", admin.email, changes);
      eventId = (await tx.orderEvent.create({ data: { orderId, title: "Order cancelled — stock put back", actor: actorLabel(admin), emailed: false }, select: { id: true } })).id;
    });
    if (cancelled) {
      const { customerEmail } = await notifyOrderCancelled(orderId, "Cancelled — stock restored", admin);
      if (customerEmail === "SENT") await markEventEmailed(eventId);
    }
    refresh(orderId);
    await afterStockChanged(changes);
    return OK;
  });
}

export async function refundOrder(orderId: string): Promise<Result> {
  return guarded("refundOrder", async () => {
    const admin = await requireAdmin();
    const changes: StockChange[] = [];
    // Refunding an order that hadn't shipped and that the customer asked to cancel *is* the
    // cancellation being confirmed — so the customer gets the cancellation email, not just the team.
    let confirmsCancellation = false;
    let eventId = "";
    await db.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } });
      if (!order) throw new UserError("That order no longer exists.");

      // Atomic claim on the REFUNDED transition: two concurrent refund clicks could otherwise both
      // read status as not-yet-refunded before either commits, and both restock — double-crediting
      // inventory that was only actually returned once. A cancelled order was already restocked, so
      // it can't be refunded (and restocked) a second time either.
      const claimed = await tx.order.updateMany({
        where: { id: orderId, status: { notIn: ["REFUNDED", "CANCELLED"] } },
        data: { status: "REFUNDED", paymentStatus: "REFUNDED" },
      });
      if (claimed.count === 0) throw new UserError("This order is already refunded or cancelled — its stock was already put back, so nothing was changed.");
      confirmsCancellation = order.cancellationRequestedAt !== null && (CANCELLABLE_STATUSES as readonly string[]).includes(order.status);
      await restockItems(tx, order, "Order refunded", admin.email, changes);
      eventId = (await tx.orderEvent.create({ data: { orderId, title: "Order refunded — stock put back", actor: actorLabel(admin), emailed: false }, select: { id: true } })).id;
    });
    if (confirmsCancellation) {
      const { customerEmail } = await notifyOrderCancelled(orderId, "Refunded — stock restored (the customer had asked to cancel)", admin);
      if (customerEmail === "SENT") await markEventEmailed(eventId);
    } else await notifyOrderUpdated(orderId, "Refunded — stock restored", admin);
    refresh(orderId);
    await afterStockChanged(changes);
    return OK;
  });
}

export async function updateOrderNotes(orderId: string, notes: string): Promise<Result> {
  return guarded("updateOrderNotes", async () => {
    await requireAdmin();
    const found = await db.order.updateMany({ where: { id: orderId }, data: { internalNotes: notes } });
    if (found.count === 0) return fail("That order no longer exists.");
    revalidatePath(`/admin/orders/${orderId}`);
    return OK;
  });
}

/**
 * For an order that was marked delivered under the old buttons and whose cash was never marked as
 * received: marks it received (and the payment paid). An order that goes to Paid from now on gets
 * all of this in the same step, so this only ever shows for those older orders.
 */
export async function markBalanceCollected(orderId: string): Promise<Result> {
  return guarded("markBalanceCollected", async () => {
    const admin = await requireAdmin();
    const found = await db.$transaction(async (tx) => {
      const claimed = await tx.order.updateMany({
        where: { id: orderId, status: "DELIVERED", balanceCollected: false },
        data: { balanceCollected: true, cashCollectedAt: new Date(), paymentStatus: "PAID" },
      });
      if (claimed.count > 0) await tx.orderEvent.create({ data: { orderId, title: "Cash marked as received", actor: actorLabel(admin), emailed: false } });
      return claimed.count;
    });
    if (found === 0) return fail("That order is not waiting for its cash to be marked received.");
    await notifyOrderUpdated(orderId, "Cash on delivery marked as received", admin);
    refresh(orderId);
    return OK;
  });
}
