/**
 * The rules for what a coupon costs and what its owner (an influencer or partner) earns from it.
 * Client-safe: no database access, so the admin's forms and the server share one definition.
 *
 *  THE CUT        Each coupon can carry a promised cut: a percentage of what the customer paid for the
 *                 items (the products after the coupon is taken off — delivery is not included), or a
 *                 fixed amount per order. The amount an order earned is worked out and stored on the
 *                 order's coupon record (DiscountRedemption.commissionAmount) when the order is placed,
 *                 so changing the promised rate later never rewrites what was already earned.
 *
 *  WHEN IT COUNTS An order's cut is EARNED once the order counts as a sale in Finance (delivered, or paid
 *                 in advance) and has not been cancelled, refunded or returned. An order still on its way
 *                 is WAITING: its cut is shown, but isn't owed yet. A cancelled / refunded / returned order,
 *                 or one left out of the finance reports (a test order), is LEFT_OUT: it earns nothing and
 *                 its discount isn't counted as a cost, because the sale didn't happen.
 *
 *  WHAT IS OWED   The cut earned on EARNED orders, minus everything already paid to the owner.
 *
 * The same three-way rule is applied in SQL by src/lib/coupon-stats.ts — keep the two in step.
 */

export type CommissionKind = "PERCENT" | "FIXED";
export type CommissionConfig = { type: CommissionKind | null; value: number };

/** Statuses of an order that fell through: nothing was really sold. */
export const LOST_ORDER_STATUSES = ["CANCELLED", "REFUNDED", "RETURNED"] as const;

export type CutState = "EARNED" | "WAITING" | "LEFT_OUT";

export const CUT_STATE_LABEL: Record<CutState, string> = {
  EARNED: "Counted",
  WAITING: "Waiting for delivery",
  LEFT_OUT: "Not counted",
};

export function cutState(order: { status: string; paymentStatus: string; excludeFromFinance: boolean }): CutState {
  if (order.excludeFromFinance || (LOST_ORDER_STATUSES as readonly string[]).includes(order.status)) return "LEFT_OUT";
  if (order.status === "DELIVERED" || order.paymentStatus === "PAID") return "EARNED";
  return "WAITING";
}

/** Whole paisa, so percentages are worked out in integers and a half-paisa always rounds up the same way. */
const cents = (taka: number) => Math.round(taka * 100);

/**
 * What one order earns the coupon's owner. `subtotal` and `discount` are the order's products total and the
 * coupon's item discount (0 for a free-delivery coupon). A percentage is taken on what is left after the
 * discount; a percentage may have at most two decimals (7.25%).
 */
export function commissionFor(config: CommissionConfig, order: { subtotal: number; discount: number }): number {
  if (!config.type || !(config.value > 0)) return 0;
  if (config.type === "FIXED") return cents(config.value) / 100;
  const base = Math.max(cents(order.subtotal) - cents(order.discount), 0);
  const hundredthsOfAPercent = Math.round(config.value * 100);
  return Math.round((base * hundredthsOfAPercent) / 10000) / 100;
}

/** "10% of the items' value" / "৳150 per order" / null when no cut is set. */
export function commissionLabel(config: CommissionConfig, formatMoney: (n: number) => string): string | null {
  if (!config.type || !(config.value > 0)) return null;
  return config.type === "PERCENT" ? `${config.value}% of the items' value` : `${formatMoney(config.value)} per order`;
}
