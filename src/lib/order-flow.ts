import "server-only";
import { db } from "@/lib/db";
import type { $Enums } from "@/generated/prisma/client";
import { UserError } from "@/lib/action-errors";
import { actorLabel, notifyAdvanceRecorded, notifyOrderStage, type CustomerEmail } from "@/lib/notifications";
import { formatTaka, toNumber } from "@/lib/money";
import { looksLikeEmail } from "@/lib/message-templates";
import { METHOD_LABEL } from "@/lib/finance";
import { ADMIN_STATUS_LABEL } from "@/lib/order-status";
import {
  ACTIVE_STATUSES,
  STAGE_BY_KEY,
  advanceColumns,
  advanceEventTitle,
  advanceProblem,
  coveredByAdvance,
  planStageChange,
  stageChangeTitle,
  stageEmailTitle,
  stageOfStatus,
  type StageKey,
} from "@/lib/order-stages";

/**
 * What happens to an order after it is placed, in one place the admin actions (src/actions/admin-orders.ts)
 * and the tests both call: moving it to any stage, and recording or removing an advance. Each one
 *
 *   1. changes the order in ONE atomic step that only succeeds if the order is still where the admin saw
 *      it (so a double click, or two people at once, can't both win — and can't both email the customer),
 *   2. writes a line in the order's history (who, what, when), in the same transaction,
 *   3. then — outside the transaction, and never failing the change if it goes wrong — emails the
 *      customer (unless the admin chose not to) and tells the brand.
 *
 * Refusals are `UserError`s with a message written for the admin.
 */

export type Actor = { name: string | null; email: string; role: "ADMIN" | "STAFF" };

type Method = $Enums.FinanceMethod;

const label = (key: StageKey) => STAGE_BY_KEY[key].label;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Sending is best-effort: whatever goes wrong, the change itself has already been saved. */
async function bestEffort<T>(what: string, fallback: T, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    console.error(`[order-flow] ${what} failed after the order was saved`, e);
    return fallback;
  }
}

/** The history line says the customer was emailed only once an email really was written. */
export async function markEventEmailed(eventId: string) {
  await bestEffort("marking the history line emailed", null, () => db.orderEvent.update({ where: { id: eventId }, data: { emailed: true } }));
}

export type StageChange = {
  from: StageKey;
  to: StageKey;
  /** What became of the email to the customer. */
  email: CustomerEmail;
};

/**
 * Puts an order at `target` — from any stage, forwards or back. `courier` / `trackingRef` are the
 * delivery details typed on the screen (only used for Shipped and Out for delivery; a website order
 * needs a tracking reference to be Shipped, so the customer can follow it).
 */
export async function changeOrderStage(
  orderId: string,
  target: StageKey,
  actor: Actor,
  input: { courier?: string; trackingRef?: string; emailCustomer: boolean },
): Promise<StageChange> {
  const order = await db.order.findUnique({
    where: { id: orderId },
    select: {
      status: true,
      source: true,
      paymentStatus: true,
      paymentMethod: true,
      total: true,
      advanceAmount: true,
      deliveredAt: true,
      cashCollectedAt: true,
      balanceCollected: true,
      trackingCourier: true,
      trackingRef: true,
    },
  });
  if (!order) throw new UserError("That order no longer exists.");

  const from = stageOfStatus(order.status);
  if (!from) throw new UserError(`This order is ${ADMIN_STATUS_LABEL[order.status].toLowerCase()}, so it can't be moved to another stage.`);
  if (from === target) throw new UserError(`This order is already at ${label(target)}. Pick a different stage.`);

  // Delivery details travel with the two stages where the courier has it.
  const wantsTracking = target === "SHIPPED" || target === "OUT_FOR_DELIVERY";
  const courier = wantsTracking && input.courier !== undefined ? input.courier.trim() || null : order.trackingCourier;
  const trackingRef = wantsTracking && input.trackingRef !== undefined ? input.trackingRef.trim() || null : order.trackingRef;
  if (target === "SHIPPED" && order.source === "ONLINE" && !trackingRef) {
    // A recorded sale can be Shipped without a courier reference; a website order needs one so the customer can track it.
    throw new UserError("Enter the tracking reference before setting the order to Shipped.");
  }

  const patch = planStageChange(
    {
      status: order.status,
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod,
      total: toNumber(order.total),
      advanceAmount: toNumber(order.advanceAmount),
      deliveredAt: order.deliveredAt,
      cashCollectedAt: order.cashCollectedAt,
      balanceCollected: order.balanceCollected,
    },
    target,
    new Date(),
  );

  const detail = wantsTracking && (courier || trackingRef) ? ` (${[courier, trackingRef && `ref ${trackingRef}`].filter(Boolean).join(", ")})` : "";
  const eventId = await db.$transaction(async (tx) => {
    // The claim: only succeeds while the order is still at the status the admin was looking at.
    const claimed = await tx.order.updateMany({
      where: { id: orderId, status: order.status },
      data: { ...patch, ...(wantsTracking ? { trackingCourier: courier, trackingRef } : {}) },
    });
    if (claimed.count === 0) {
      throw new UserError("This order was just changed by someone else, so nothing was changed. Reload the page to see where it is now.");
    }
    const event = await tx.orderEvent.create({
      data: { orderId, title: `${stageChangeTitle(from, target)}${detail}`, actor: actorLabel(actor), emailed: false },
      select: { id: true },
    });
    return event.id;
  });

  const { customerEmail } = await bestEffort<{ customerEmail: CustomerEmail }>("stage emails", { customerEmail: input.emailCustomer ? "NOT_SENT" : "SKIPPED" }, () =>
    notifyOrderStage(orderId, from, target, actor, { emailCustomer: input.emailCustomer }),
  );
  if (customerEmail === "SENT") await markEventEmailed(eventId);
  return { from, to: target, email: customerEmail };
}

export type AdvanceInput = {
  amount: number;
  method: Method | null;
  note: string;
  emailCustomer: boolean;
};

/**
 * Records the advance a customer paid before delivery — or changes it, if one is already recorded. The
 * order keeps its stage; it just shows "Advance paid ৳X · Balance due ৳Y". An advance that covers the
 * whole total makes it paid in full (nothing to pay on delivery).
 */
export async function recordAdvance(orderId: string, input: AdvanceInput, actor: Actor): Promise<{ email: CustomerEmail }> {
  const order = await db.order.findUnique({
    where: { id: orderId },
    select: {
      status: true,
      paymentStatus: true,
      paymentMethod: true,
      total: true,
      advanceAmount: true,
      advancePaidAt: true,
    },
  });
  if (!order) throw new UserError("That order no longer exists.");
  if (!stageOfStatus(order.status)) throw new UserError(`This order is ${ADMIN_STATUS_LABEL[order.status].toLowerCase()}, so an advance can't be recorded on it.`);

  const total = toNumber(order.total);
  const problem = advanceProblem(total, input.amount);
  if (problem) throw new UserError(problem);

  const before = toNumber(order.advanceAmount);
  const cols = advanceColumns(total, input.amount);
  const now = new Date();

  // An advance that covers everything pays a cash-on-delivery order in full; if it is later lowered,
  // the order is owed again (an order that is Paid keeps its payment either way).
  let paymentStatus: $Enums.PaymentStatus | undefined;
  if (order.paymentMethod === "COD" && order.status !== "DELIVERED") {
    if (coveredByAdvance({ total, advanceAmount: cols.advanceAmount })) paymentStatus = "PAID";
    else if (coveredByAdvance({ total, advanceAmount: before }) && order.paymentStatus === "PAID") paymentStatus = "PENDING";
  }

  const note = input.note.trim().slice(0, 300);
  const title = advanceEventTitle(before, cols.advanceAmount, input.method ? (METHOD_LABEL[input.method] ?? input.method) : null);

  const eventId = await db.$transaction(async (tx) => {
    const claimed = await tx.order.updateMany({
      where: { id: orderId, status: { in: [...ACTIVE_STATUSES] } },
      data: {
        ...cols,
        advancePaidAt: before > 0 ? (order.advancePaidAt ?? now) : now,
        advanceMethod: input.method,
        advanceNote: note || null,
        ...(paymentStatus ? { paymentStatus } : {}),
      },
    });
    if (claimed.count === 0) throw new UserError("This order has ended (cancelled, refunded or returned) in the meantime, so the advance wasn't recorded.");
    const event = await tx.orderEvent.create({ data: { orderId, title, actor: actorLabel(actor), emailed: false }, select: { id: true } });
    return event.id;
  });

  const { customerEmail } = await bestEffort<{ customerEmail: CustomerEmail }>("advance emails", { customerEmail: input.emailCustomer ? "NOT_SENT" : "SKIPPED" }, () =>
    notifyAdvanceRecorded(orderId, actor, { emailCustomer: input.emailCustomer }),
  );
  if (customerEmail === "SENT") await markEventEmailed(eventId);
  return { email: customerEmail };
}

/** Takes a recorded advance off the order again (a mistake, or the money was returned). The customer isn't emailed; the brand is told. */
export async function removeAdvance(orderId: string, actor: Actor): Promise<{ removed: number }> {
  const order = await db.order.findUnique({
    where: { id: orderId },
    select: { status: true, paymentStatus: true, paymentMethod: true, total: true, advanceAmount: true },
  });
  if (!order) throw new UserError("That order no longer exists.");
  const before = toNumber(order.advanceAmount);
  if (before <= 0) throw new UserError("There is no advance recorded on this order.");

  const total = toNumber(order.total);
  // An order the advance had paid in full is owed again; one that is Paid keeps its payment.
  const owedAgain =
    order.paymentMethod === "COD" && order.status !== "DELIVERED" && order.paymentStatus === "PAID" && coveredByAdvance({ total, advanceAmount: before });

  await db.$transaction(async (tx) => {
    const claimed = await tx.order.updateMany({
      where: { id: orderId, advanceAmount: order.advanceAmount },
      data: {
        advanceAmount: 0,
        balanceDue: round2(total),
        advancePercent: null,
        advancePaidAt: null,
        advanceMethod: null,
        advanceNote: null,
        ...(owedAgain ? { paymentStatus: "PENDING" as const } : {}),
      },
    });
    if (claimed.count === 0) throw new UserError("The advance was just changed by someone else, so nothing was changed. Reload the page to see it.");
    await tx.orderEvent.create({ data: { orderId, title: `Advance of ${formatTaka(before)} removed`, actor: actorLabel(actor), emailed: false } });
  });
  return { removed: before };
}

/**
 * A sale was just recorded by hand: email the customer the message for the stage it was recorded at —
 * "Order placed" with the receipt, for a new order — when the admin wanted that. The sale is already
 * saved, so whatever goes wrong here is reported, never thrown. `eventId` is the history line the email
 * belongs to; it is marked "customer emailed" only if an email really was written. A sale recorded by
 * hand is never announced to the brand — the team made it.
 */
export async function emailRecordedSale(orderId: string, stage: StageKey, actor: Actor, eventId: string | null): Promise<CustomerEmail> {
  const { customerEmail } = await bestEffort<{ customerEmail: CustomerEmail }>("recorded-sale email", { customerEmail: "NOT_SENT" }, () =>
    notifyOrderStage(orderId, null, stage, actor, { emailCustomer: true, notifyBrand: false }),
  );
  if (customerEmail === "SENT" && eventId) await markEventEmailed(eventId);
  return customerEmail;
}

/**
 * Sends the customer the email for the stage the order is at, once more — for one that never went out
 * (it was unticked, that message was switched off, or the order had no email address then) or that
 * failed. Nothing about the order changes and the brand is not told again; the history records it.
 */
export async function resendStageEmail(orderId: string, actor: Actor): Promise<{ stage: StageKey; email: CustomerEmail }> {
  const order = await db.order.findUnique({ where: { id: orderId }, select: { status: true, email: true, isPreorder: true } });
  if (!order) throw new UserError("That order no longer exists.");
  const stage = stageOfStatus(order.status);
  if (!stage) throw new UserError(`This order is ${ADMIN_STATUS_LABEL[order.status].toLowerCase()}, so there is no stage email to send.`);
  if (!looksLikeEmail(order.email)) throw new UserError("There is no valid email address on this order, so there is nobody to email.");

  const { customerEmail } = await notifyOrderStage(orderId, stage, stage, actor, { emailCustomer: true, notifyBrand: false });
  if (customerEmail === "NOT_SENT") {
    const preorder = stage === "PLACED" && order.isPreorder;
    throw new UserError(`No email went out — the “${stageEmailTitle(stage, order.isPreorder)}” message is switched off (Content CMS → ${preorder ? "Preorder emails" : "Order emails"}).`);
  }
  await db.orderEvent.create({
    data: { orderId, title: `Email sent again: ${label(stage)}`, actor: actorLabel(actor), emailed: customerEmail === "SENT" },
  });
  return { stage, email: customerEmail };
}
