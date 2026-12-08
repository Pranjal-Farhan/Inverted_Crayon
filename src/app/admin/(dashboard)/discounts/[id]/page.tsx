import Link from "next/link";
import { notFound } from "next/navigation";
import type { Prisma } from "@/generated/prisma/client";
import { requireAdminPage } from "@/lib/admin-guard";
import { canAccessArea } from "@/lib/admin-areas";
import { db } from "@/lib/db";
import { formatTaka, formatTakaPrecise, toNumber } from "@/lib/money";
import { COUPON_STATUS_LABEL, couponBenefitLabel, couponStatus } from "@/lib/coupon-format";
import { CUT_STATE_LABEL, LOST_ORDER_STATUSES, commissionLabel, cutState, type CutState } from "@/lib/coupon-cut";
import { couponTotals } from "@/lib/coupon-stats";
import { dhakaDay, todayDhaka } from "@/lib/finance-dates";
import { LocalDate } from "@/components/admin/LocalDate";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { CouponCutPanel } from "@/components/admin/CouponCutPanel";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ show?: string; page?: string }> };

const PAGE_SIZE = 25;
const FILTERS = ["all", "counted", "waiting", "left-out"] as const;
type Filter = (typeof FILTERS)[number];

const LOST = [...LOST_ORDER_STATUSES];
/** The same three-way rule as src/lib/coupon-cut.ts (cutState), as a database filter on the order. */
const ORDER_WHERE: Record<Filter, Prisma.OrderWhereInput | undefined> = {
  all: undefined,
  counted: { excludeFromFinance: false, status: { notIn: LOST }, OR: [{ status: "DELIVERED" }, { paymentStatus: "PAID" }] },
  waiting: { excludeFromFinance: false, status: { notIn: LOST, not: "DELIVERED" }, paymentStatus: { not: "PAID" } },
  "left-out": { OR: [{ excludeFromFinance: true }, { status: { in: LOST } }] },
};

const STATE_TONE: Record<CutState, string> = {
  EARNED: "text-lime",
  WAITING: "text-yellow",
  LEFT_OUT: "text-muted-2",
};

export default async function CouponDetailPage({ params, searchParams }: Props) {
  const admin = await requireAdminPage("discounts");
  const canSeeCut = canAccessArea(admin.role, "finance");
  const { id } = await params;
  const sp = await searchParams;
  const show: Filter = (FILTERS as readonly string[]).includes(sp.show ?? "") ? (sp.show as Filter) : "all";
  const requestedPage = Math.max(Number.parseInt(sp.page ?? "1", 10) || 1, 1);

  const coupon = await db.discount.findUnique({
    where: { id },
    include: { _count: { select: { products: true } } },
  });
  if (!coupon) notFound();

  const totals = (await couponTotals([id])).get(id)!;
  const inFilter = { all: totals.earnedOrders + totals.waitingOrders + totals.leftOutOrders, counted: totals.earnedOrders, waiting: totals.waitingOrders, "left-out": totals.leftOutOrders };
  const pages = Math.max(Math.ceil(inFilter[show] / PAGE_SIZE), 1);
  const page = Math.min(requestedPage, pages);

  const [redemptions, payouts] = await Promise.all([
    db.discountRedemption.findMany({
      where: { discountId: id, ...(ORDER_WHERE[show] ? { order: ORDER_WHERE[show] } : {}) },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        order: {
          select: {
            id: true,
            number: true,
            status: true,
            paymentStatus: true,
            excludeFromFinance: true,
            subtotal: true,
            discountAmount: true,
            shippingCost: true,
            total: true,
            createdAt: true,
            email: true,
            shippingFullName: true,
            customerId: true,
          },
        },
      },
    }),
    canSeeCut ? db.couponPayout.findMany({ where: { discountId: id }, orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }] }) : Promise.resolve([]),
  ]);

  const now = new Date();
  const status = couponStatus(coupon, now);
  const benefit = couponBenefitLabel({ type: coupon.type, value: toNumber(coupon.value), maxDiscountAmount: coupon.maxDiscountAmount != null ? toNumber(coupon.maxDiscountAmount) : null });
  const rules = [coupon.minSpend != null ? `min spend ${formatTaka(toNumber(coupon.minSpend))}` : null, coupon.firstOrderOnly ? "first order only" : null].filter(Boolean);
  const cutConfig = { type: coupon.commissionType, value: toNumber(coupon.commissionValue) };
  const discountGiven = totals.discountEarned + totals.discountWaiting;
  const counted = totals.earnedOrders + totals.waitingOrders;
  const freeShipping = coupon.type === "FREE_SHIPPING";

  const filterHref = (f: Filter, p = 1) => `/admin/discounts/${id}${f === "all" && p === 1 ? "" : `?${new URLSearchParams({ ...(f !== "all" ? { show: f } : {}), ...(p > 1 ? { page: String(p) } : {}) })}`}`;
  const filterLabels: Record<Filter, string> = { all: "All", counted: "Counted", waiting: "Waiting for delivery", "left-out": "Not counted" };

  return (
    <div>
      <Link href="/admin/discounts" className="text-cyan mb-3 inline-block text-sm">
        ← Coupons
      </Link>

      <div className="mb-4.5 border border-line bg-panel p-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-impact text-[26px] tracking-[1px]">{coupon.code}</h2>
          <StatusBadge status={COUPON_STATUS_LABEL[status]} />
          <Link href={`/admin/discounts?edit=${coupon.id}`} className="ml-auto text-sm text-cyan hover:underline">
            Edit rules
          </Link>
        </div>
        <p className="mt-1.5 text-sm text-[#ddd]">
          {benefit}
          {rules.length > 0 && <span className="text-muted"> · {rules.join(" · ")}</span>}
          <span className="text-muted">
            {" "}
            · {coupon.scope === "GLOBAL" ? "valid on every product" : `product-locked (${coupon._count.products} ${coupon._count.products === 1 ? "product" : "products"})`}
          </span>
        </p>
      </div>

      <div className="grid grid-cols-2 gap-px border border-line bg-line desktop:grid-cols-4">
        <Stat label="ORDERS">
          {counted}
          <small className="mt-0.5 block text-[12px] font-normal text-muted-2">
            {totals.earnedOrders} counted · {totals.waitingOrders} waiting
            {totals.leftOutOrders > 0 && ` · ${totals.leftOutOrders} not counted`}
          </small>
        </Stat>
        <Stat label={freeShipping ? "DELIVERY WAIVED" : "DISCOUNT GIVEN"}>
          <span className="text-lime">{formatTakaPrecise(discountGiven)}</span>
          <small className="mt-0.5 block text-[12px] font-normal text-muted-2">
            {formatTakaPrecise(totals.discountEarned)} on counted orders
            {totals.discountWaiting > 0 && ` · ${formatTakaPrecise(totals.discountWaiting)} on orders waiting`}
          </small>
        </Stat>
        <Stat label="ORDER VALUE">
          {formatTakaPrecise(totals.orderValue)}
          <small className="mt-0.5 block text-[12px] font-normal text-muted-2">what customers paid, delivery included</small>
        </Stat>
        {canSeeCut ? (
          <Stat label="TOTAL COST OF THIS COUPON">
            <span className="text-lime">{formatTakaPrecise(totals.totalCost)}</span>
            <small className="mt-0.5 block text-[12px] font-normal text-muted-2">discount + influencer cut</small>
          </Stat>
        ) : (
          <Stat label="NOT COUNTED">
            <span className="text-muted">{formatTakaPrecise(totals.discountLeftOut)}</span>
            <small className="mt-0.5 block text-[12px] font-normal text-muted-2">on cancelled / returned orders</small>
          </Stat>
        )}
      </div>
      <p className="mt-2 text-[12px] text-muted-2">
        <strong className="font-medium text-muted">Counted</strong> = Paid, or paid in full up front. <strong className="font-medium text-muted">Waiting</strong> = placed, shipped or out for delivery.{" "}
        <strong className="font-medium text-muted">Not counted</strong> = cancelled, refunded, returned, or left out of the finance reports — the sale didn&apos;t happen, so neither the discount nor a cut is counted.
      </p>

      {canSeeCut && (
        <CouponCutPanel
          discountId={coupon.id}
          code={coupon.code}
          influencerName={coupon.influencerName ?? ""}
          influencerContact={coupon.influencerContact ?? ""}
          commissionType={coupon.commissionType}
          commissionValue={toNumber(coupon.commissionValue)}
          cutLabel={commissionLabel(cutConfig, formatTaka)}
          orderCount={totals.earnedOrders + totals.waitingOrders + totals.leftOutOrders}
          totals={{ cutEarned: totals.cutEarned, cutWaiting: totals.cutWaiting, cutLeftOut: totals.cutLeftOut, paid: totals.paid, due: totals.due }}
          payouts={payouts.map((p) => ({
            id: p.id,
            amount: toNumber(p.amount),
            day: dhakaDay(p.paidAt),
            method: p.method,
            note: p.note,
            recordedBy: p.recordedBy,
          }))}
          today={todayDhaka()}
        />
      )}

      <section className="mt-6">
        <div className="mb-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <h3 className="font-label text-[14px] tracking-[1.2px] text-muted">ORDERS THAT USED {coupon.code}</h3>
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <Link
                key={f}
                href={filterHref(f)}
                prefetch={false}
                className={`border px-3 py-1 text-[13px] ${show === f ? "border-lime text-lime" : "border-line-2 text-muted hover:text-paper"}`}
              >
                {filterLabels[f]} <span className="text-muted-2">({inFilter[f]})</span>
              </Link>
            ))}
          </div>
        </div>

        {redemptions.length === 0 ? (
          <p className="border border-dashed border-line-2 px-4 py-6 text-center text-sm text-muted-2">
            {inFilter.all === 0
              ? `No order has used this coupon yet.${coupon.usedCount > 0 ? " (Its use counter predates the order records, so those earlier uses aren't listed.)" : ""}`
              : "No orders in this view."}
          </p>
        ) : (
          <div className="overflow-x-auto border border-line bg-panel">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b border-line-2 text-left text-muted">
                  {["Order", "Date", "Customer", "Status", "Products", freeShipping ? "Delivery waived" : "Discount", "Order total", ...(canSeeCut ? ["Influencer cut"] : [])].map((h) => (
                    <th key={h} className="font-label px-3 py-2.5 text-[12px] font-normal tracking-[0.8px]">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {redemptions.map((r) => {
                  const o = r.order;
                  const state = cutState(o);
                  const dim = state === "LEFT_OUT";
                  return (
                    <tr key={r.id} className={`border-b border-line ${dim ? "opacity-60" : ""}`}>
                      <td className="px-3 py-2.5">
                        <Link href={`/admin/orders/${o.id}`} prefetch={false} className="text-cyan hover:underline">
                          {o.number}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-muted">
                        <LocalDate iso={o.createdAt.toISOString()} withTime />
                      </td>
                      <td className="px-3 py-2.5">
                        {o.customerId ? (
                          <Link href={`/admin/customers/${o.customerId}`} prefetch={false} className="text-cyan hover:underline">
                            {o.shippingFullName}
                          </Link>
                        ) : (
                          <span>
                            {o.shippingFullName} <span className="text-[12px] text-muted-2">(guest)</span>
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={o.status} />
                        {o.excludeFromFinance && <div className="mt-0.5 text-[11px] text-muted-2">left out of reports</div>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">{formatTakaPrecise(toNumber(o.subtotal))}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-lime">{formatTakaPrecise(toNumber(r.amount))}</td>
                      <td className="whitespace-nowrap px-3 py-2.5">{formatTakaPrecise(toNumber(o.total))}</td>
                      {canSeeCut && (
                        <td className="whitespace-nowrap px-3 py-2.5">
                          {toNumber(r.commissionAmount) > 0 || cutConfig.type ? (
                            <>
                              <span className={STATE_TONE[state]}>{formatTakaPrecise(toNumber(r.commissionAmount))}</span>
                              <div className="text-[11px] text-muted-2">{CUT_STATE_LABEL[state]}</div>
                            </>
                          ) : (
                            <span className="text-muted-2">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {pages > 1 && (
          <div className="mt-3 flex items-center justify-between text-sm text-muted">
            <span>
              Page {page} of {pages} · {inFilter[show]} orders
            </span>
            <span className="flex gap-3">
              {page > 1 && (
                <Link href={filterHref(show, page - 1)} prefetch={false} className="text-cyan hover:underline">
                  ← Newer
                </Link>
              )}
              {page < pages && (
                <Link href={filterHref(show, page + 1)} prefetch={false} className="text-cyan hover:underline">
                  Older →
                </Link>
              )}
            </span>
          </div>
        )}
      </section>
    </div>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="bg-panel px-4 py-3">
      <div className="font-label text-[11px] tracking-[1.2px] text-muted-2">{label}</div>
      <div className="mt-1 text-lg font-medium">{children}</div>
    </div>
  );
}
