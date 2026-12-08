import { requireAdminPage } from "@/lib/admin-guard";
import Link from "next/link";
import { db } from "@/lib/db";
import { formatTaka, toNumber } from "@/lib/money";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { Panel } from "@/components/admin/Panel";
import { AutoSubmitSelect } from "@/components/admin/AutoSubmitSelect";
import { parseSearchAmount, parseSearchDateRange } from "@/lib/admin-search";
import { METHOD_LABEL } from "@/lib/finance";
import { ADMIN_STATUS_LABEL } from "@/lib/order-status";
import { ORDER_STAGES, paymentView, stageOfStatus } from "@/lib/order-stages";
import type { $Enums, Prisma } from "@/generated/prisma/client";

type Props = {
  searchParams: Promise<{ status?: string; payment?: string; source?: string; q?: string }>;
};

// The filter offers the four stages (each covers every stored status that reads as it) and the three
// endings. A link made before the stages existed (?status=PENDING, ?status=DELIVERED…) still works.
const FILTERS: { value: string; label: string; statuses: $Enums.OrderStatus[] }[] = [
  ...ORDER_STAGES.map((s) => ({ value: s.key, label: s.label, statuses: [...s.statuses] })),
  ...(["CANCELLED", "REFUNDED", "RETURNED"] as const).map((s) => ({ value: s, label: ADMIN_STATUS_LABEL[s], statuses: [s] })),
];
const filterFor = (param: string | undefined) =>
  FILTERS.find((f) => f.value === param) ?? FILTERS.find((f) => (f.statuses as string[]).includes(param ?? "")) ?? null;
const PAYMENT_METHODS: $Enums.PaymentMethod[] = ["BKASH", "SSLCOMMERZ", "COD"];
const SOURCES = [["", "Website + recorded"], ["ONLINE", "Website orders"], ["RECORDED", "Recorded sales"]] as const;

export default async function AdminOrdersPage({ searchParams }: Props) {
  await requireAdminPage("orders");
  const { status, payment, source, q: rawQ } = await searchParams;
  const q = rawQ?.trim();
  const statusFilter = filterFor(status);

  const searchConditions: Prisma.OrderWhereInput[] = [];
  if (q) {
    searchConditions.push(
      { number: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
      { shippingFullName: { contains: q, mode: "insensitive" } },
      { phone: { contains: q, mode: "insensitive" } },
      { shippingPhone: { contains: q, mode: "insensitive" } },
      { trackingRef: { contains: q, mode: "insensitive" } },
    );
    const amount = parseSearchAmount(q);
    if (amount != null) searchConditions.push({ total: amount });
    const dateRange = parseSearchDateRange(q);
    if (dateRange) searchConditions.push({ createdAt: dateRange });
  }

  const orders = await db.order.findMany({
    where: {
      status: statusFilter ? { in: statusFilter.statuses } : undefined,
      source: source === "ONLINE" || source === "RECORDED" ? source : undefined,
      paymentMethod:
        payment && PAYMENT_METHODS.includes(payment as $Enums.PaymentMethod)
          ? (payment as $Enums.PaymentMethod)
          : undefined,
      OR: searchConditions.length > 0 ? searchConditions : undefined,
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  return (
    <div>
      <form className="mb-3.5 flex flex-wrap items-center gap-2.5" method="get">
        <input
          name="q"
          defaultValue={q}
          placeholder="Search order #, name, email, phone, tracking, amount, date…"
          className="min-w-[280px] border border-line-2 bg-panel px-2.5 py-2 text-sm outline-none focus:border-lime"
        />
        <AutoSubmitSelect name="source" defaultValue={source ?? ""} className="border border-line-2 bg-panel px-2.5 py-2 text-sm">
          {SOURCES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </AutoSubmitSelect>
        <AutoSubmitSelect name="status" defaultValue={statusFilter?.value ?? ""} className="border border-line-2 bg-panel px-2.5 py-2 text-sm">
          <option value="">All stages</option>
          {FILTERS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </AutoSubmitSelect>
        <AutoSubmitSelect name="payment" defaultValue={payment ?? ""} className="border border-line-2 bg-panel px-2.5 py-2 text-sm">
          <option value="">All payments</option>
          {PAYMENT_METHODS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </AutoSubmitSelect>
        <button type="submit" className="border border-line-2 px-3 py-2 text-sm hover:border-lime">
          Filter
        </button>
      </form>

      <Panel className="!p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line-2 text-left text-muted">
              {["Order", "Customer", "Total", "Payment", "Status", "Date"].map((h) => (
                <th key={h} className="font-label px-4 py-2.5 text-[13px] tracking-[0.8px]">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id} className="group border-b border-line hover:bg-panel-2">
                <td className="p-0">
                  <Link href={`/admin/orders/${o.id}`} className="flex items-center gap-1.5 px-4 py-2.5 group-hover:text-lime">
                    {o.number}
                    {o.source === "RECORDED" && (
                      <span className="font-label inline-block bg-cyan px-1.5 py-0.5 text-[10px] tracking-[0.6px] text-ink">RECORDED</span>
                    )}
                    {o.isPreorder && (
                      <span className="font-label inline-block bg-yellow px-1.5 py-0.5 text-[10px] tracking-[0.6px] text-ink">
                        PREORDER
                      </span>
                    )}
                  </Link>
                </td>
                <td className="p-0">
                  <Link href={`/admin/orders/${o.id}`} className="block px-4 py-2.5">
                    {o.source === "RECORDED" ? `${o.shippingFullName}${o.phone ? ` · ${o.phone}` : ""}` : o.email}
                  </Link>
                </td>
                <td className="p-0">
                  <Link href={`/admin/orders/${o.id}`} className="block px-4 py-2.5">
                    {formatTaka(toNumber(o.total))}
                  </Link>
                </td>
                <td className="p-0">
                  <Link href={`/admin/orders/${o.id}`} className="block px-4 py-2.5">
                    {o.source === "RECORDED" ? (METHOD_LABEL[o.recordedMethod ?? "OTHER"] ?? o.recordedMethod) : o.paymentMethod}
                  </Link>
                </td>
                <td className="p-0">
                  <Link href={`/admin/orders/${o.id}`} className="flex flex-wrap items-center gap-1.5 px-4 py-2.5">
                    <StatusBadge status={o.status} />
                    {stageOfStatus(o.status) && toNumber(o.advanceAmount) > 0 && (
                      <span
                        className="font-label inline-block bg-lime px-1.5 py-0.5 text-[10px] tracking-[0.6px] text-ink"
                        title={paymentView({ status: o.status, paymentStatus: o.paymentStatus, paymentMethod: o.paymentMethod, recordedMethod: o.source === "RECORDED" ? o.recordedMethod : null, total: toNumber(o.total), advanceAmount: toNumber(o.advanceAmount) }).line}
                      >
                        ADVANCE {formatTaka(toNumber(o.advanceAmount))}
                      </span>
                    )}
                  </Link>
                </td>
                <td className="p-0">
                  <Link href={`/admin/orders/${o.id}`} className="block px-4 py-2.5">
                    {o.createdAt.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}
                  </Link>
                </td>
              </tr>
            ))}
            {orders.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-muted">
                  No orders match.
                </td>
              </tr>
            )}
          </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
