import { variantPreorderEligible } from "@/lib/product-view";
import { resolveShippingCost } from "@/lib/shipping";
import type { ShippingRates } from "@/lib/store-settings";
import { formatTaka } from "@/lib/money";
import {
  advanceColumns,
  coveredByAdvance,
  paymentView,
  planStageChange,
  type PaymentView,
  type StageKey,
  type StageSnapshot,
} from "@/lib/order-stages";

/**
 * The rules for a sale recorded by hand, in one client-safe place — the form uses them to say what
 * will happen, the server uses them to do it, so the two can't disagree. A sale recorded by hand is
 * an order like one placed on the website, so the rules are the website's:
 *
 *  - a size's line is STOCK / PREORDER / SOLD_OUT (lineKinds, below);
 *  - the sale starts at a stage — Order placed, Shipped, Out for delivery or Paid — and is stored
 *    exactly as if it had been placed and then moved there (newSaleState);
 *  - an advance is recorded the way "Record advance" records it on an order (advance columns, and an
 *    advance that covers the whole total pays it in full);
 *  - the delivery charge is the one the website would charge for that area and those products.
 */

// ------------------------------------------------------------------------------ stock, preorder, sold out

/**
 * How each size on a sale recorded by hand is recorded:
 *
 *  STOCK     the size is in stock: its units come off the shelf, as for any sale.
 *  PREORDER  the size is sold out and open to preorder (the website's own rule, variantPreorderEligible):
 *            the line is recorded as a preorder and takes no stock.
 *  SOLD_OUT  sold out, and preorder is switched off for that size: it can't be sold.
 *
 * Editing a sale never changes what it already took: a size the sale holds stock for stays a STOCK line
 * even if the shelf has since run out (those units are with the customer — turning the line into a preorder
 * would "give them back" and overstate the stock, and a size with preorder off would refuse to save at all);
 * a size the sale holds as a preorder stays a PREORDER while its quantity doesn't go up, so changing a
 * discount on a preorder sale whose stock has since arrived doesn't suddenly take stock.
 */
export type LineKind = "STOCK" | "PREORDER" | "SOLD_OUT";

export type VariantState = { stockQty: number; noPreorder: boolean };

/** What a sale already holds, per size: units taken off the shelf, and units recorded as preorders (which took none). */
export type Held = { stock: ReadonlyMap<string, number>; preorder: ReadonlyMap<string, number> };

const NOTHING_HELD: Held = { stock: new Map(), preorder: new Map() };

/** What a saved sale holds, worked out from its lines (a line without a size — an old sale — counts for none). */
export function heldKinds(items: ReadonlyArray<{ variantId: string | null; qty: number; isPreorder: boolean }>): { stock: Map<string, number>; preorder: Map<string, number> } {
  const stock = new Map<string, number>();
  const preorder = new Map<string, number>();
  for (const i of items) {
    if (!i.variantId) continue;
    const into = i.isPreorder ? preorder : stock;
    into.set(i.variantId, (into.get(i.variantId) ?? 0) + i.qty);
  }
  return { stock, preorder };
}

/**
 * `wanted` is the quantity per size on the sale (the same size on two lines counts once, summed);
 * `held` is, when editing, what the sale already holds (see heldKinds) — nothing for a new sale.
 */
export function lineKinds(
  wanted: ReadonlyMap<string, number>,
  variants: ReadonlyMap<string, VariantState>,
  held: Held = NOTHING_HELD,
): Map<string, LineKind> {
  const kinds = new Map<string, LineKind>();
  for (const [id, qty] of wanted) {
    const v = variants.get(id);
    if (!v) continue;
    if ((held.stock.get(id) ?? 0) > 0) kinds.set(id, "STOCK");
    else if (variantPreorderEligible(v)) kinds.set(id, "PREORDER");
    else if ((held.preorder.get(id) ?? 0) >= qty) kinds.set(id, "PREORDER");
    else if (v.stockQty <= 0) kinds.set(id, "SOLD_OUT");
    else kinds.set(id, "STOCK");
  }
  return kinds;
}

// ------------------------------------------------------------------------------ stage and payment of a new sale

const round2 = (n: number) => Math.round(n * 100) / 100;

/** What a new sale is stored as, in the columns the order carries (see newSaleState). */
export type NewSaleState = {
  status: StageSnapshot["status"];
  paymentStatus: StageSnapshot["paymentStatus"];
  deliveredAt: Date | null;
  cashCollectedAt: Date | null;
  balanceCollected: boolean;
  advanceAmount: number;
  /** What is left to pay (on delivery) after the advance. */
  balanceDue: number;
  /** The advance as a share of the total, or null when there is none. */
  advancePercent: number | null;
  advancePaidAt: Date | null;
};

/**
 * What a sale recorded at `stage` is stored as: "placed, then moved to that stage" — the same rules
 * as moving an order (planStageChange), so a sale recorded as Shipped is just like an order that
 * was placed and shipped.
 *
 *  - Order placed (and Shipped, Out for delivery): not paid. The money is due on delivery and the
 *    sale does not count in Total Sales yet.
 *  - Paid: delivered and paid — it counts now, on `when`.
 *  - An advance is recorded as "Record advance" records it: the amount, what is left, its share of the
 *    total, the day it came in. One that covers the whole total pays the order in full up front, so it
 *    counts (on its order date) even before it is delivered.
 */
export function newSaleState(input: { stage: StageKey; total: number; advance: number; when: Date }): NewSaleState {
  const total = Math.max(round2(input.total), 0);
  const cols = advanceColumns(total, input.advance);
  const placed: StageSnapshot = {
    status: "PENDING",
    paymentStatus: coveredByAdvance({ total, advanceAmount: cols.advanceAmount }) ? "PAID" : "PENDING",
    paymentMethod: "COD",
    total,
    advanceAmount: cols.advanceAmount,
    deliveredAt: null,
    cashCollectedAt: null,
    balanceCollected: false,
  };
  const patch = planStageChange(placed, input.stage, input.when);
  return {
    status: patch.status,
    paymentStatus: patch.paymentStatus ?? placed.paymentStatus,
    deliveredAt: patch.deliveredAt ?? null,
    cashCollectedAt: patch.cashCollectedAt ?? null,
    balanceCollected: patch.balanceCollected ?? false,
    advanceAmount: cols.advanceAmount,
    balanceDue: cols.balanceDue,
    advancePercent: cols.advanceAmount > 0 ? cols.advancePercent : null,
    advancePaidAt: cols.advanceAmount > 0 ? input.when : null,
  };
}

/** How much of a sale has been paid, in words — the answer every page and email gives (paymentView), for a sale about to be recorded. */
export function newSalePayment(input: { stage: StageKey; total: number; advance: number; method: string }): PaymentView {
  const state = newSaleState({ stage: input.stage, total: input.total, advance: input.advance, when: new Date(0) });
  return paymentView({
    status: state.status,
    paymentStatus: state.paymentStatus,
    paymentMethod: "COD",
    recordedMethod: input.method,
    total: input.total,
    advanceAmount: state.advanceAmount,
  });
}

type PaymentStatus = StageSnapshot["paymentStatus"];

export type EditedPayment =
  | { ok: true; advanceAmount: number; balanceDue: number; advancePercent: number | null; paymentStatus?: PaymentStatus }
  | { ok: false; error: string };

/**
 * What an edit of a saved sale changes about its payment. The advance stays as recorded (it is changed
 * from the order's Advance box), but the total can move, so what is left to pay is worked out again —
 * and an advance can't exceed the new total. A cash-on-delivery sale that is not yet Paid follows its
 * advance exactly as "Record advance" does: one that now covers the whole total pays it in full, and one
 * that no longer does (the total went up) makes it owed again. Any other payment is left as it was.
 */
export function editedSalePayment(o: {
  status: string;
  paymentStatus: PaymentStatus;
  paymentMethod: string;
  oldTotal: number;
  newTotal: number;
  advance: number;
}): EditedPayment {
  const total = Math.max(round2(o.newTotal), 0);
  const advance = Math.max(round2(o.advance), 0);
  if (advance > total) {
    return {
      ok: false,
      error: `The advance paid (${formatTaka(advance)}) is more than this sale now comes to (${formatTaka(total)}). Lower the advance first (the Advance box on this page), then change the sale.`,
    };
  }
  const cols = advanceColumns(total, advance);
  let paymentStatus: PaymentStatus | undefined;
  if (o.paymentMethod === "COD" && o.status !== "DELIVERED") {
    if (coveredByAdvance({ total, advanceAmount: advance })) paymentStatus = "PAID";
    else if (coveredByAdvance({ total: o.oldTotal, advanceAmount: advance }) && o.paymentStatus === "PAID") paymentStatus = "PENDING";
  }
  return {
    ok: true,
    advanceAmount: cols.advanceAmount,
    balanceDue: cols.balanceDue,
    advancePercent: cols.advanceAmount > 0 ? cols.advancePercent : null,
    ...(paymentStatus ? { paymentStatus } : {}),
  };
}

// ------------------------------------------------------------------------------ delivery

/** Where the sale goes: the website's two delivery areas, or nowhere (handed over in person). */
export type DeliveryArea = "INSIDE_DHAKA" | "OUTSIDE_DHAKA" | "NONE";

export const DELIVERY_AREAS: readonly { key: DeliveryArea; label: string }[] = [
  { key: "INSIDE_DHAKA", label: "Inside Dhaka" },
  { key: "OUTSIDE_DHAKA", label: "Outside Dhaka" },
  { key: "NONE", label: "No delivery (handed over in person)" },
];

/** The per-product delivery charges a size's product carries (null = use the store's rate). */
export type DeliveryOverrides = { deliveryChargeInsideDhaka: number | null; deliveryChargeOutsideDhaka: number | null };

/**
 * What the website would charge for delivery to `area` for these products: the store's rate for the
 * area, unless a product carries its own charge, in which case the highest one wins (they ship as one
 * parcel) — the checkout's own rule (resolveShippingCost), so a sale recorded by hand starts from the
 * same number. The admin can still type a different charge.
 */
export function websiteDeliveryCharge(area: DeliveryArea, products: DeliveryOverrides[], rates: ShippingRates): number {
  return area === "NONE" ? 0 : resolveShippingCost(products, area, rates);
}
