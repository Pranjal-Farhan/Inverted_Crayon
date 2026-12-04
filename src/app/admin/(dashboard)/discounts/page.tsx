import { requireAdminPage } from "@/lib/admin-guard";
import { canAccessArea } from "@/lib/admin-areas";
import { db } from "@/lib/db";
import { toNumber } from "@/lib/money";
import { couponStatus } from "@/lib/coupon-format";
import { commissionLabel } from "@/lib/coupon-cut";
import { couponTotals } from "@/lib/coupon-stats";
import { formatTaka } from "@/lib/money";
import { DiscountManager, type CouponRow } from "@/components/admin/DiscountManager";

type Props = { searchParams: Promise<{ edit?: string }> };

export default async function AdminDiscountsPage({ searchParams }: Props) {
  const admin = await requireAdminPage("discounts");
  // What an influencer is owed is money owed to a person: it follows Finance's rule (see admin-coupon-cut.ts).
  const canSeeCut = canAccessArea(admin.role, "finance");
  const { edit } = await searchParams;
  const [coupons, totals] = await Promise.all([
    db.discount.findMany({
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { products: true } } },
    }),
    couponTotals(),
  ]);
  const now = new Date();

  const rows: CouponRow[] = coupons.map((c) => {
    const t = totals.get(c.id);
    const counted = (t?.earnedOrders ?? 0) + (t?.waitingOrders ?? 0);
    const cut = {
      type: c.commissionType,
      value: toNumber(c.commissionValue),
    };
    return {
      id: c.id,
      code: c.code,
      type: c.type,
      value: toNumber(c.value),
      maxDiscountAmount: c.maxDiscountAmount != null ? toNumber(c.maxDiscountAmount) : null,
      minSpend: c.minSpend != null ? toNumber(c.minSpend) : null,
      firstOrderOnly: c.firstOrderOnly,
      usageLimit: c.usageLimit,
      usedCount: c.usedCount,
      startsAt: c.startsAt?.toISOString() ?? null,
      endsAt: c.endsAt?.toISOString() ?? null,
      scope: c.scope,
      active: c.active,
      status: couponStatus(c, now),
      productCount: c._count.products,
      orderCount: counted,
      discountGiven: (t?.discountEarned ?? 0) + (t?.discountWaiting ?? 0),
      // Only for accounts that can open Finance: who the code belongs to and what they are owed.
      influencer: canSeeCut
        ? {
            name: c.influencerName,
            cutLabel: commissionLabel(cut, formatTaka),
            totalCost: t?.totalCost ?? 0,
            due: t?.due ?? 0,
          }
        : null,
    };
  });

  return <DiscountManager coupons={rows} initialEditId={edit ?? null} />;
}
