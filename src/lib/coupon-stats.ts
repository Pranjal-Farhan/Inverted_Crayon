import "server-only";
import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";

/**
 * The numbers behind the coupons list and each coupon's own page, worked out by the database in one
 * pass over the order records. What counts and what doesn't follows src/lib/coupon-cut.ts (cutState):
 * the CASE below is the SQL form of that function.
 */

export type CouponTotals = {
  /** Orders that count (delivered or paid in advance). */
  earnedOrders: number;
  /** Orders placed but not yet delivered or paid. */
  waitingOrders: number;
  /** Cancelled, refunded, returned or left-out orders. */
  leftOutOrders: number;
  /** What the coupon took off (or the delivery it waived) on counted orders, and on orders still on their way. */
  discountEarned: number;
  discountWaiting: number;
  /** The same, on orders that didn't count — shown so nothing seems to vanish. */
  discountLeftOut: number;
  /** Order totals (what customers paid, delivery included) on counted and waiting orders. */
  orderValue: number;
  /** The owner's cut on counted orders (owed once delivered), on waiting orders, and on orders that didn't count. */
  cutEarned: number;
  cutWaiting: number;
  cutLeftOut: number;
  /** Everything paid to the owner so far. */
  paid: number;
  /** Cut earned − paid. Negative = paid ahead of what's earned. */
  due: number;
  /** Discount + owner's cut, counted and waiting orders: what this coupon has cost us so far. */
  totalCost: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

const EMPTY: CouponTotals = {
  earnedOrders: 0, waitingOrders: 0, leftOutOrders: 0,
  discountEarned: 0, discountWaiting: 0, discountLeftOut: 0,
  orderValue: 0, cutEarned: 0, cutWaiting: 0, cutLeftOut: 0, paid: 0, due: 0, totalCost: 0,
};

type Row = {
  id: string;
  e_orders: number; w_orders: number; l_orders: number;
  e_disc: number; w_disc: number; l_disc: number;
  value: number;
  e_cut: number; w_cut: number; l_cut: number;
};

/** Totals for the given coupons (all of them when `ids` is omitted). A coupon nobody has used yet gets all zeros. */
export async function couponTotals(ids?: string[]): Promise<Map<string, CouponTotals>> {
  if (ids && ids.length === 0) return new Map();
  const [rows, payouts] = await Promise.all([
    db.$queryRaw<Row[]>(Prisma.sql`
      SELECT r."discountId" AS id,
        (COUNT(*) FILTER (WHERE s.state = 'EARNED'))::int AS e_orders,
        (COUNT(*) FILTER (WHERE s.state = 'WAITING'))::int AS w_orders,
        (COUNT(*) FILTER (WHERE s.state = 'LEFT_OUT'))::int AS l_orders,
        COALESCE(SUM(r.amount) FILTER (WHERE s.state = 'EARNED'), 0)::float8 AS e_disc,
        COALESCE(SUM(r.amount) FILTER (WHERE s.state = 'WAITING'), 0)::float8 AS w_disc,
        COALESCE(SUM(r.amount) FILTER (WHERE s.state = 'LEFT_OUT'), 0)::float8 AS l_disc,
        COALESCE(SUM(o.total) FILTER (WHERE s.state <> 'LEFT_OUT'), 0)::float8 AS value,
        COALESCE(SUM(r."commissionAmount") FILTER (WHERE s.state = 'EARNED'), 0)::float8 AS e_cut,
        COALESCE(SUM(r."commissionAmount") FILTER (WHERE s.state = 'WAITING'), 0)::float8 AS w_cut,
        COALESCE(SUM(r."commissionAmount") FILTER (WHERE s.state = 'LEFT_OUT'), 0)::float8 AS l_cut
      FROM "DiscountRedemption" r
      JOIN "Order" o ON o.id = r."orderId"
      CROSS JOIN LATERAL (
        SELECT CASE
          WHEN o."excludeFromFinance" OR o.status IN ('CANCELLED', 'REFUNDED', 'RETURNED') THEN 'LEFT_OUT'
          WHEN o.status = 'DELIVERED' OR o."paymentStatus" = 'PAID' THEN 'EARNED'
          ELSE 'WAITING'
        END AS state
      ) s
      ${ids ? Prisma.sql`WHERE r."discountId" IN (${Prisma.join(ids)})` : Prisma.empty}
      GROUP BY r."discountId"
    `),
    db.couponPayout.groupBy({
      by: ["discountId"],
      _sum: { amount: true },
      ...(ids ? { where: { discountId: { in: ids } } } : {}),
    }),
  ]);

  const paidById = new Map(payouts.map((p) => [p.discountId, p._sum.amount ? Number(p._sum.amount) : 0]));
  const result = new Map<string, CouponTotals>();
  for (const r of rows) {
    const paid = round2(paidById.get(r.id) ?? 0);
    const cutEarned = round2(r.e_cut);
    const cutWaiting = round2(r.w_cut);
    result.set(r.id, {
      earnedOrders: r.e_orders, waitingOrders: r.w_orders, leftOutOrders: r.l_orders,
      discountEarned: round2(r.e_disc), discountWaiting: round2(r.w_disc), discountLeftOut: round2(r.l_disc),
      orderValue: round2(r.value),
      cutEarned, cutWaiting, cutLeftOut: round2(r.l_cut),
      paid,
      due: round2(cutEarned - paid),
      totalCost: round2(r.e_disc + r.w_disc + cutEarned + cutWaiting),
    });
  }
  // Payments recorded for a coupon with no orders left (rare) and every unused coupon.
  for (const [id, paid] of paidById) {
    if (!result.has(id)) result.set(id, { ...EMPTY, paid: round2(paid), due: round2(-paid) });
  }
  if (ids) for (const id of ids) if (!result.has(id)) result.set(id, EMPTY);
  return result;
}

export function emptyTotals(): CouponTotals {
  return EMPTY;
}
