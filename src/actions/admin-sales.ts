"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { getAdminForArea } from "@/lib/admin-guard";
import { entryDate, todayDhaka } from "@/lib/finance-dates";
import { afterStockChanged, changeStock, type StockChange } from "@/lib/stock";
import { fail, guarded, OK, UserError, type Result } from "@/lib/action-errors";
import { ACTIVE_STATUSES, advanceEventTitle, advanceProblem, stageEmailTitle, type StageKey } from "@/lib/order-stages";
import { editedSalePayment, heldKinds, lineKinds, newSalePayment, newSaleState } from "@/lib/recorded-sale";
import { actorLabel, type CustomerEmail } from "@/lib/notifications";
import { emailRecordedSale } from "@/lib/order-flow";
import { looksLikeEmail } from "@/lib/message-templates";
import { METHOD_LABEL } from "@/lib/finance";
import { toNumber } from "@/lib/money";

/**
 * Sales recorded by hand (Instagram, text messages, in person…). A recorded sale is a real Order with
 * source = RECORDED, and it follows the online order system: it starts at a stage (Order placed by
 * default — not paid — or Shipped, Out for delivery, Paid), can carry an advance, keeps a history, can
 * email the customer its confirmation, and moves between stages from its Orders page like any other
 * order. Its stock moves through the same stock module as a website order — taken when it is recorded,
 * put back if it is cancelled, refunded, edited down or deleted. Only catalogue products can be sold
 * this way, so the stock and the buying cost are always known.
 *
 * A size that is sold out but open to preorder (the website's rule — src/lib/recorded-sale.ts) can be
 * sold too: it is recorded as a preorder line, exactly as the checkout would, and takes no stock.
 */

const METHODS = ["CASH", "BKASH", "BANK", "CARD", "OTHER"] as const;
const STAGES = ["PLACED", "SHIPPED", "OUT_FOR_DELIVERY", "PAID"] as const;
const AREAS = ["INSIDE_DHAKA", "OUTSIDE_DHAKA", "NONE"] as const;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date.");
const money = (label: string) =>
  z.coerce.number({ error: `${label} must be a number.` }).finite().min(0, `${label} can't be negative.`).max(1_000_000_000, `${label} is too large.`);
const text = (max: number) => z.string().trim().max(max);

const itemSchema = z.object({
  variantId: z.string().min(1, "Choose a product for every line."),
  qty: z.coerce.number({ error: "Quantity must be a number." }).int("Quantity must be a whole number.").min(1, "Quantity must be at least 1.").max(100_000),
  unitPrice: money("Price"),
});

const saleSchema = z.object({
  id: z.string().optional(),
  date: day,
  customerName: text(120).min(1, "Enter the customer's name."),
  customerPhone: text(40),
  customerEmail: text(160).refine((v) => v === "" || /^\S+@\S+\.\S+$/.test(v), "That email address doesn't look right."),
  customerAddress: text(300),
  // How the customer pays (or paid) — Cash means cash on delivery.
  method: z.enum(METHODS, { error: "Pick how it is paid." }),
  // The rest of this block only matters when recording a NEW sale: an existing sale's stage moves from its
  // Orders page, and its advance from the Advance box there.
  stage: z.enum(STAGES, { error: "Pick the order's stage." }),
  deliveryArea: z.enum(AREAS, { error: "Pick where it is delivered." }),
  advance: money("Advance"),
  advanceMethod: z.enum(METHODS, { error: "Pick how the advance was paid." }),
  advanceNote: text(300),
  courier: text(80),
  trackingRef: text(120),
  emailCustomer: z.boolean(),
  discount: money("Discount"),
  deliveryCharge: money("Delivery charge"),
  notes: text(500),
  items: z.array(itemSchema).min(1, "Add at least one product."),
});

const round2 = (n: number) => Math.round(n * 100) / 100;

async function requireFinance() {
  const admin = await getAdminForArea("finance");
  if (!admin) throw new UserError("Not authorized — recording and editing sales is for admin accounts.");
  return admin;
}

function refresh(orderId?: string) {
  revalidatePath("/admin/finance", "layout");
  revalidatePath("/admin/orders");
  if (orderId) revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/admin/inventory");
}

function newSaleNumber(): string {
  return `MS-${todayDhaka().replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;
}

/**
 * What a saved sale tells the page: `preorder` / `stock` are how many of its lines were recorded as preorders
 * (no stock taken) and how many took stock; the rest says where it stands — its stage, what is paid and due, whether
 * it counts in Total Sales, and what became of the email to the customer (only for a new sale, and only if asked).
 */
export type SavedSale = Result & {
  orderId?: string;
  preorder?: number;
  stock?: number;
  stage?: StageKey;
  /** "Cash on delivery · ৳2,250 due on delivery", "Advance paid ৳500 · Balance due ৳1,750 on delivery", "Paid in full"… */
  paymentLine?: string;
  /** It adds to Total Sales now (Paid, or paid in full up front). */
  counted?: boolean;
  email?: CustomerEmail;
};

export async function saveRecordedSale(_prev: Result | null, formData: FormData): Promise<SavedSale> {
  return guarded("saveRecordedSale", async () => {
    const admin = await requireFinance();

    let items: unknown;
    try {
      items = JSON.parse(String(formData.get("items") ?? "[]"));
    } catch {
      return fail("The products couldn't be read — reload the page and try again.");
    }
    const method = formData.get("method");
    const parsed = saleSchema.safeParse({
      id: formData.get("id") || undefined,
      date: formData.get("date"),
      customerName: formData.get("customerName") ?? "",
      customerPhone: formData.get("customerPhone") ?? "",
      customerEmail: formData.get("customerEmail") ?? "",
      customerAddress: formData.get("customerAddress") ?? "",
      method,
      stage: formData.get("stage") || "PLACED",
      deliveryArea: formData.get("deliveryArea") || "INSIDE_DHAKA",
      advance: formData.get("advance") || 0,
      advanceMethod: formData.get("advanceMethod") || method,
      advanceNote: formData.get("advanceNote") ?? "",
      courier: formData.get("courier") ?? "",
      trackingRef: formData.get("trackingRef") ?? "",
      emailCustomer: formData.get("emailCustomer") === "on",
      discount: formData.get("discount") || 0,
      deliveryCharge: formData.get("deliveryCharge") || 0,
      notes: formData.get("notes") ?? "",
      items,
    });
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the form and try again.");
    const d = parsed.data;

    // The same product on two lines is one line for stock purposes; each keeps its own price.
    const wanted = new Map<string, number>();
    for (const i of d.items) wanted.set(i.variantId, (wanted.get(i.variantId) ?? 0) + i.qty);

    const variants = await db.variant.findMany({
      where: { id: { in: [...wanted.keys()] } },
      select: { id: true, sku: true, size: true, color: true, productId: true, product: { select: { id: true, title: true } } },
    });
    if (variants.length !== wanted.size) return fail("One of the products no longer exists — remove that line and try again.");
    const variantById = new Map(variants.map((v) => [v.id, v]));

    const subtotal = round2(d.items.reduce((s, i) => s + i.qty * i.unitPrice, 0));
    if (d.discount > subtotal) return fail("The discount can't be more than the products come to.");
    const total = round2(subtotal - d.discount + d.deliveryCharge);
    const when = entryDate(d.date);

    // A NEW sale starts at the chosen stage, stored exactly as an order placed and then moved there would be
    // (src/lib/recorded-sale.ts): Order placed is not paid — it counts in Total Sales once Paid (or paid in full
    // by an advance). An existing sale's stage and advance are not touched here: they move from its order page.
    if (!d.id && d.advance > 0) {
      const problem = advanceProblem(total, d.advance);
      if (problem) return fail(problem);
    }
    const stage: StageKey = d.stage;
    const wantsTracking = stage === "SHIPPED" || stage === "OUT_FOR_DELIVERY";
    const courier = wantsTracking ? d.courier || null : null;
    const trackingRef = wantsTracking ? d.trackingRef || null : null;
    // Only a new sale is emailed here, only if the admin wanted that, and only if an address was typed in.
    const emailRequested = !d.id && d.emailCustomer;

    const changes: StockChange[] = [];
    let orderId = d.id ?? "";
    let preorderLines = 0;
    let stockLines = 0;
    let recordedEventId: string | null = null;
    // What the saved sale looks like, for the answer to the page.
    let paymentLine = "";
    let counted = false;

    await db.$transaction(async (tx) => {
      // When editing: the sale as it is now — what it already took off the shelf, and what it already holds as preorders, stays so.
      const existing = d.id ? await tx.order.findUnique({ where: { id: d.id }, include: { items: true } }) : null;
      if (d.id) {
        if (!existing || existing.source !== "RECORDED") throw new UserError("That sale no longer exists.");
        if (!(ACTIVE_STATUSES as readonly string[]).includes(existing.status)) {
          throw new UserError("This sale was cancelled, refunded or returned, so it can't be edited. Record a new sale instead.");
        }
      }
      const held = heldKinds(existing?.items ?? []);

      // Which sizes are preorders is decided here, on the stock as it is right now — never on what the form showed.
      const states = new Map((await tx.variant.findMany({ where: { id: { in: [...wanted.keys()] } }, select: { id: true, stockQty: true, noPreorder: true } })).map((v) => [v.id, v]));
      const kinds = lineKinds(wanted, states, held);
      const soldOut = [...kinds].filter(([, kind]) => kind === "SOLD_OUT").map(([id]) => variantById.get(id)!);
      if (soldOut.length > 0) {
        const names = soldOut.map((v) => `${v.product.title} (${v.size} / ${v.color})`).join(", ");
        throw new UserError(
          soldOut.length === 1
            ? `${names} is sold out and preorder is switched off for that size, so it can't be sold. Switch preorder on for it (Products → edit the size) or restock it first.`
            : `${names} are sold out and preorder is switched off for those sizes, so they can't be sold. Switch preorder on for them (Products → edit) or restock them first.`,
        );
      }
      const isPreorderSize = (variantId: string) => kinds.get(variantId) === "PREORDER";
      // Only the units that really come off the shelf: a preorder size takes none.
      const stockWanted = new Map([...wanted].filter(([variantId]) => !isPreorderSize(variantId)));

      const lines = d.items.map((i) => {
        const v = variantById.get(i.variantId)!;
        return {
          productId: v.productId,
          variantId: v.id,
          productTitleSnapshot: v.product.title,
          variantLabelSnapshot: `${v.size} / ${v.color}`,
          qty: i.qty,
          unitPrice: i.unitPrice,
          lineTotal: round2(i.qty * i.unitPrice),
          isPreorder: isPreorderSize(v.id),
        };
      });
      preorderLines = lines.filter((l) => l.isPreorder).length;
      stockLines = lines.length - preorderLines;
      const common = {
        subtotal,
        shippingCost: d.deliveryCharge,
        discountAmount: d.discount,
        total,
        email: d.customerEmail,
        phone: d.customerPhone,
        shippingFullName: d.customerName,
        shippingPhone: d.customerPhone,
        shippingLine1: d.customerAddress,
        internalNotes: d.notes || null,
        recordedMethod: d.method,
      };

      if (d.id && existing) {
        // What is left to pay moves with the total, and an advance can't exceed it (see editedSalePayment).
        const edited = editedSalePayment({
          status: existing.status,
          paymentStatus: existing.paymentStatus,
          paymentMethod: existing.paymentMethod,
          oldTotal: toNumber(existing.total),
          newTotal: total,
          advance: toNumber(existing.advanceAmount),
        });
        if (!edited.ok) throw new UserError(edited.error);
        // Net stock change per size: what the edited sale holds minus what it held before.
        const before = held.stock;
        const after = stockWanted;
        const touched = new Set([...before.keys(), ...after.keys()]);
        // Units coming back first, then units going out — all inside this one transaction, so any refusal undoes everything.
        for (const id of touched) {
          const give = (before.get(id) ?? 0) - (after.get(id) ?? 0);
          if (give > 0) changes.push(await changeStock(tx, { variantId: id, delta: give, reason: "ORDER_RESTORED", orderId: d.id, orderNumber: existing.number, note: "Recorded sale edited", actorEmail: admin.email }));
        }
        for (const id of touched) {
          const take = (after.get(id) ?? 0) - (before.get(id) ?? 0);
          if (take > 0) changes.push(await changeStock(tx, { variantId: id, delta: -take, reason: "ORDER_PLACED", orderId: d.id, orderNumber: existing.number, note: "Recorded sale edited", actorEmail: admin.email }));
        }
        await tx.orderItem.deleteMany({ where: { orderId: d.id } });
        await tx.order.update({
          where: { id: d.id },
          data: {
            ...common,
            isPreorder: preorderLines > 0,
            createdAt: when,
            // A sale that is already Paid (stored Delivered) keeps its delivery day, and the day its cash came in,
            // in step with its sale date.
            ...(existing.status === "DELIVERED" ? { deliveredAt: when, cashCollectedAt: when } : {}),
            // What is left to pay, and — only if the advance now covers (or no longer covers) the whole total — the payment.
            balanceDue: edited.balanceDue,
            advancePercent: edited.advancePercent,
            ...(edited.paymentStatus ? { paymentStatus: edited.paymentStatus } : {}),
            items: { create: lines },
          },
        });
        return;
      }

      let number = "";
      for (let attempt = 0; attempt < 8 && !number; attempt++) {
        const candidate = newSaleNumber();
        if (!(await tx.order.findUnique({ where: { number: candidate }, select: { id: true } }))) number = candidate;
      }
      if (!number) throw new UserError("Couldn't make a sale number — try again.");

      // Stored as an order placed and moved to `stage` would be: Order placed is not paid; an advance is recorded as
      // "Record advance" records it; Paid is delivered and paid on the sale's day.
      const s = newSaleState({ stage, total, advance: d.advance, when });
      const created = await tx.order.create({
        data: {
          ...common,
          number,
          source: "RECORDED",
          recordedBy: admin.email,
          status: s.status,
          isPreorder: preorderLines > 0,
          paymentMethod: "COD", // placeholder: the real method is recordedMethod
          paymentStatus: s.paymentStatus,
          // Where it is delivered (a sale handed over in person has no delivery — the placeholder zone is kept, with a charge of nothing).
          shippingZone: d.deliveryArea === "OUTSIDE_DHAKA" ? "OUTSIDE_DHAKA" : "INSIDE_DHAKA",
          shippingArea: "",
          shippingDistrict: "",
          shippingPostcode: "",
          createdAt: when,
          deliveredAt: s.deliveredAt,
          cashCollectedAt: s.cashCollectedAt,
          balanceCollected: s.balanceCollected,
          advanceAmount: s.advanceAmount,
          balanceDue: s.balanceDue,
          advancePercent: s.advancePercent,
          advancePaidAt: s.advancePaidAt,
          advanceMethod: s.advanceAmount > 0 ? d.advanceMethod : null,
          advanceNote: s.advanceAmount > 0 ? d.advanceNote || null : null,
          trackingCourier: courier,
          trackingRef,
          items: { create: lines },
        },
      });
      orderId = created.id;
      for (const [variantId, qty] of stockWanted) {
        changes.push(await changeStock(tx, { variantId, delta: -qty, reason: "ORDER_PLACED", orderId: created.id, orderNumber: number, note: "Recorded sale", actorEmail: admin.email }));
      }

      // The order's history starts with who recorded it, at which stage, and the advance if there is one — as a stage
      // change or an advance on any order is listed.
      const by = actorLabel(admin);
      const detail = courier || trackingRef ? ` (${[courier, trackingRef && `ref ${trackingRef}`].filter(Boolean).join(", ")})` : "";
      const recordedEvent = await tx.orderEvent.create({
        data: { orderId: created.id, title: `Sale recorded — ${stageEmailTitle(stage, preorderLines > 0)}${detail}`, actor: by, emailed: false },
        select: { id: true, createdAt: true },
      });
      recordedEventId = recordedEvent.id;
      if (s.advanceAmount > 0) {
        await tx.orderEvent.create({
          data: {
            orderId: created.id,
            title: advanceEventTitle(0, s.advanceAmount, METHOD_LABEL[d.advanceMethod] ?? d.advanceMethod),
            actor: by,
            emailed: false,
            // One transaction gives both lines the same clock reading; the advance comes just after the sale it belongs to.
            createdAt: new Date(recordedEvent.createdAt.getTime() + 1),
          },
        });
      }
      paymentLine = newSalePayment({ stage, total, advance: s.advanceAmount, method: d.method }).line;
      counted = s.status === "DELIVERED" || s.paymentStatus === "PAID";
    });

    await afterStockChanged(changes);
    // The sale is saved; telling the customer about it is best-effort and never undoes it. (An address with the box
    // unticked is reported as "not emailed"; no address and no ticking says nothing.)
    const hasAddress = looksLikeEmail(d.customerEmail);
    const email: CustomerEmail | undefined = d.id
      ? undefined
      : emailRequested
        ? hasAddress
          ? await emailRecordedSale(orderId, stage, admin, recordedEventId)
          : "NOT_SENT"
        : hasAddress
          ? "SKIPPED"
          : undefined;
    refresh(orderId);
    return {
      ok: true,
      error: "",
      orderId,
      preorder: preorderLines,
      stock: stockLines,
      ...(d.id ? {} : { stage, paymentLine, counted }),
      ...(email ? { email } : {}),
    };
  });
}

/** Deletes recorded sales, putting back the stock of any that still held it. Each is handled on its own; refusals are reported by name. */
export async function deleteRecordedSales(ids: string[]): Promise<Result> {
  return guarded("deleteRecordedSales", async () => {
    const admin = await requireFinance();
    const changes: StockChange[] = [];
    const problems: string[] = [];
    let deleted = 0;
    for (const id of ids) {
      try {
        await db.$transaction(async (tx) => {
          const order = await tx.order.findUnique({ where: { id }, include: { items: true } });
          if (!order) return; // already gone: deleting is idempotent
          if (order.source !== "RECORDED") throw new UserError("Only recorded sales can be deleted here — website orders are kept (cancel or refund them from Orders).");
          // Only a sale that still holds its stock gives it back: cancelled and refunded ones already did.
          if ((ACTIVE_STATUSES as readonly string[]).includes(order.status)) {
            // (heldKinds: preorder lines and lines without a size took no stock, so there is nothing to give back for them.)
            for (const [variantId, qty] of heldKinds(order.items).stock) {
              changes.push(await changeStock(tx, { variantId, delta: qty, reason: "ORDER_RESTORED", orderId: id, orderNumber: order.number, note: "Recorded sale deleted", actorEmail: admin.email }));
            }
          }
          await tx.order.delete({ where: { id } });
        });
        deleted += 1;
      } catch (e) {
        if (e instanceof UserError) problems.push(e.message);
        else throw e;
      }
    }
    await afterStockChanged(changes);
    refresh();
    if (problems.length === 0) return OK;
    return fail(`${deleted ? `Deleted ${deleted}. ` : ""}${problems.join(" ")}`);
  });
}

export async function deleteRecordedSale(id: string): Promise<Result> {
  return deleteRecordedSales([id]);
}

/**
 * Takes website orders out of (or puts them back into) every finance report. The order itself —
 * its page, the customer's view, the stock — is untouched; only the money figures change.
 */
export async function setOrdersExcludedFromFinance(ids: string[], excluded: boolean): Promise<Result> {
  return guarded("setOrdersExcludedFromFinance", async () => {
    await requireFinance();
    const found = await db.order.updateMany({ where: { id: { in: ids } }, data: { excludeFromFinance: excluded } });
    if (found.count === 0) return fail("Those orders no longer exist — reload the page.");
    refresh();
    return OK;
  });
}
