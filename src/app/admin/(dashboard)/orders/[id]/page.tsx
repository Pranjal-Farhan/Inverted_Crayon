import { trackingText } from "@/lib/tracking-text";
import { requireAdminPage } from "@/lib/admin-guard";
import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { formatTaka, toNumber } from "@/lib/money";
import { Panel } from "@/components/admin/Panel";
import { OrderTimeline } from "@/components/storefront/OrderTimeline";
import { OrderActions } from "@/components/admin/OrderActions";
import { Avatar } from "@/components/ui/Avatar";
import { formatDhaka } from "@/lib/message-vars";
import { getAdminForArea } from "@/lib/admin-guard";
import { loadVariantOptions } from "@/lib/variant-options";
import { RecordedSaleAdmin } from "@/components/admin/RecordedSaleAdmin";
import { ADMIN_STATUS_LABEL } from "@/lib/order-status";
import { paymentView, stageOfStatus } from "@/lib/order-stages";
import { looksLikeEmail } from "@/lib/message-templates";
import { METHOD_LABEL } from "@/lib/finance";
import { dhakaDay, formatDayOf, todayDhaka } from "@/lib/finance-dates";

/** The emails an order can have sent to its customer (the order emails of src/lib/message-templates.ts). */
const CUSTOMER_ORDER_EMAILS = [
  "ORDER_CONFIRMED",
  "PREORDER_CONFIRMED",
  "ORDER_SHIPPED",
  "ORDER_OUT_FOR_DELIVERY",
  "ORDER_PAID",
  "ORDER_ADVANCE_RECEIVED",
  "ORDER_CANCELLATION_REQUESTED",
  "ORDER_CANCELLED",
] as const;

type Props = { params: Promise<{ id: string }> };

export default async function AdminOrderDetailPage({ params }: Props) {
  const admin = await requireAdminPage("orders");
  const { id } = await params;
  const order = await db.order.findUnique({
    where: { id },
    include: {
      items: { include: { product: { select: { slug: true } }, variant: { select: { sku: true } } } },
      customer: true,
      couponRedemption: { include: { discount: { select: { code: true, type: true } } } },
      events: { orderBy: { createdAt: "desc" }, take: 60 },
    },
  });
  if (!order) notFound();
  // Every email that went (or was meant to go) to this customer about the order, newest first.
  const emails = await db.emailLog.findMany({
    where: { relatedOrderId: order.number, type: { in: [...CUSTOMER_ORDER_EMAILS] } },
    orderBy: { sentAt: "desc" },
    take: 30,
  });
  const pay = paymentView({
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    recordedMethod: order.source === "RECORDED" ? order.recordedMethod : null,
    total: toNumber(order.total),
    advanceAmount: toNumber(order.advanceAmount),
  });

  const recorded = order.source === "RECORDED";
  // A sale recorded by hand is emailed too, when an address was typed in; without one there is nobody to write to.
  const hasEmail = looksLikeEmail(order.email);
  const financeAdmin = recorded ? await getAdminForArea("finance") : null;
  const variantOptions = financeAdmin ? await loadVariantOptions({ includeCost: false }) : [];
  const editable = ["PENDING", "PAID", "PROCESSING", "SHIPPED", "DELIVERED"].includes(order.status);
  const paymentLabel = recorded ? (METHOD_LABEL[order.recordedMethod ?? "OTHER"] ?? order.recordedMethod) : order.paymentMethod;

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <Link href="/admin/orders" className="text-cyan text-sm">
          ← Orders
        </Link>
        <Link
          href={`/admin/orders/${order.id}/receipt`}
          target="_blank"
          className="border border-line-2 px-3 py-1.5 text-[13px] hover:border-lime"
        >
          View / print receipt →
        </Link>
      </div>
      <div className="grid grid-cols-1 gap-4.5 desktop:grid-cols-[1.6fr_1fr]">
        <Panel>
          <div className="mb-3.5 flex items-center gap-2.5">
            <h3 className="font-impact text-[17px] uppercase tracking-[0.5px]">Order #{order.number}</h3>
            {recorded && (
              <span className="font-label inline-block bg-cyan px-2.5 py-0.5 text-[11px] tracking-[0.8px] text-ink">RECORDED SALE</span>
            )}
            {order.isPreorder && (
              <span className="font-label inline-block bg-yellow px-2.5 py-0.5 text-[11px] tracking-[0.8px] text-ink">
                PREORDER ITEM
              </span>
            )}
          </div>
          <div className="mb-3.5 flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-muted">
            <span>
              Status: <strong className="text-paper">{ADMIN_STATUS_LABEL[order.status]}</strong>
            </span>
            {pay.chip && (
              <span className="font-label inline-block self-center bg-lime px-2.5 py-0.5 text-[11px] tracking-[0.8px] text-ink">
                {pay.chip.toUpperCase()}
              </span>
            )}
            <span>{recorded ? "Order date" : "Placed"}: {formatDayOf(order.createdAt)}</span>
            {order.deliveredAt && <span>Paid &amp; delivered: {formatDayOf(order.deliveredAt)}</span>}
            <span>Order number: {order.number}</span>
          </div>
          {order.cancellationRequestedAt && (
            <div className="mb-3.5 border border-yellow/40 bg-yellow/[0.07] px-3.5 py-2.5 text-sm">
              <p className="font-label text-[12px] tracking-[1.2px] text-yellow">
                CUSTOMER REQUESTED CANCELLATION
                {(order.status === "REFUNDED" || order.status === "CANCELLED") && " · HANDLED"}
              </p>
              <p className="mt-1 text-muted">
                {formatDhaka(order.cancellationRequestedAt)} — {order.cancellationReason ?? "no reason given"}
              </p>
              {order.status !== "REFUNDED" && order.status !== "CANCELLED" && (
                <p className="mt-1 text-[12px] text-muted-2">
                  Nothing has been cancelled yet. Use Cancel order below to confirm it — the stock is restored and the customer is emailed — or contact the customer first.
                </p>
              )}
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line-2 text-left text-muted">
                {["Item", "Variant", "SKU", "Qty", "Price", "Total"].map((h) => (
                  <th key={h} className="font-label pb-2 text-[13px] tracking-[0.8px]">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {order.items.map((item) => (
                <tr key={item.id} className="border-b border-line">
                  <td className="py-2">
                    {item.product ? (
                      <Link href={`/product/${item.product.slug}`} target="_blank" className="hover:text-cyan hover:underline">
                        {item.productTitleSnapshot}
                      </Link>
                    ) : (
                      item.productTitleSnapshot
                    )}{" "}
                    {item.isPreorder && <span className="text-yellow">· preorder</span>}
                  </td>
                  <td className="py-2">{item.variantLabelSnapshot || "—"}</td>
                  <td className="py-2 text-[12px] text-muted">{item.variant?.sku ?? "—"}</td>
                  <td className="py-2">{item.qty}</td>
                  <td className="py-2">{formatTaka(toNumber(item.unitPrice))}</td>
                  <td className="py-2">{formatTaka(toNumber(item.lineTotal))}</td>
                </tr>
              ))}
            </tbody>
            </table>
          </div>
          <div className="mt-3 border-t border-line pt-3">
            {order.discountCode && (
              <div className="mb-2 flex justify-between text-sm">
                <span className="text-muted">
                  Coupon ·{" "}
                  <Link
                    href={order.couponRedemption ? `/admin/discounts/${order.couponRedemption.discountId}` : "/admin/discounts"}
                    className="text-cyan hover:underline"
                  >
                    {order.discountCode}
                  </Link>
                </span>
                <span className="text-lime">
                  {order.couponRedemption?.discount.type === "FREE_SHIPPING"
                    ? `Free delivery (${formatTaka(toNumber(order.couponRedemption.amount))} waived)`
                    : `−${formatTaka(toNumber(order.couponRedemption?.amount ?? order.discountAmount))}`}
                </span>
              </div>
            )}
            <div className="mb-1 flex justify-between text-sm text-muted">
              <span>Products</span>
              <span>{formatTaka(toNumber(order.subtotal))}</span>
            </div>
            {toNumber(order.discountAmount) > 0 && !order.discountCode && (
              <div className="mb-1 flex justify-between text-sm text-muted">
                <span>Discount</span>
                <span className="text-lime">−{formatTaka(toNumber(order.discountAmount))}</span>
              </div>
            )}
            <div className="mb-2 flex justify-between text-sm text-muted">
              <span>Delivery fee</span>
              <span>{formatTaka(toNumber(order.shippingCost))}</span>
            </div>
            <div className="flex justify-between text-paper">
              <span className="font-impact">Order total</span>
              <span className="font-impact">{formatTaka(toNumber(order.total))}</span>
            </div>
            {pay.hasAdvance && (
              <>
                <div className="mt-1 flex justify-between text-sm text-lime">
                  <span>
                    Advance paid
                    {order.advancePaidAt ? ` · ${formatDayOf(order.advancePaidAt)}` : ""}
                    {order.advanceMethod ? ` · ${METHOD_LABEL[order.advanceMethod] ?? order.advanceMethod}` : ""}
                  </span>
                  <span>−{formatTaka(pay.advance)}</span>
                </div>
                {order.advanceNote && <p className="text-[12px] text-muted">Note: {order.advanceNote}</p>}
                <div className="flex justify-between text-sm text-paper">
                  <span>{pay.paidInFull ? "Balance due" : "Balance due on delivery"}</span>
                  <span>{formatTaka(pay.balanceDue)}</span>
                </div>
              </>
            )}
            <div className="mt-1 flex justify-between text-sm text-muted">
              <span>Payment method</span>
              <span>
                {paymentLabel}
                {recorded && stageOfStatus(order.status) && ` · ${pay.paidInFull ? "paid in full" : pay.hasAdvance ? "advance paid, balance due" : "payment not received yet"}`}
              </span>
            </div>
            {order.isPreorder && (
              <p className="mt-2 text-[13px] text-yellow">Preorder Now and Our Sales Agent Will Reach Out.</p>
            )}
          </div>
          <div className="mt-4">
            <OrderActions
              orderId={order.id}
              status={order.status}
              notes={order.internalNotes ?? ""}
              source={order.source}
              courier={order.trackingCourier}
              trackingRef={order.trackingRef}
              customerEmail={order.email}
              canEditEmails={admin.role === "ADMIN"}
              total={toNumber(order.total)}
              advance={
                pay.hasAdvance
                  ? { amount: pay.advance, method: order.advanceMethod, note: order.advanceNote ?? "", paidOn: order.advancePaidAt ? formatDayOf(order.advancePaidAt) : null }
                  : null
              }
              paymentLine={pay.line}
              preorder={order.isPreorder}
              cashNotMarked={order.status === "DELIVERED" && !order.balanceCollected && toNumber(order.balanceDue) > 0 && order.paymentStatus !== "PAID"}
            />
            {recorded && financeAdmin && (
              <RecordedSaleAdmin
                canEditItems={editable}
                variants={variantOptions}
                today={todayDhaka()}
                initial={{
                  id: order.id,
                  number: order.number,
                  date: dhakaDay(order.createdAt),
                  customerName: order.shippingFullName,
                  customerPhone: order.phone,
                  customerEmail: order.email,
                  customerAddress: order.shippingLine1,
                  method: order.recordedMethod ?? "CASH",
                  statusLabel: ADMIN_STATUS_LABEL[order.status],
                  paymentLine: pay.line || "—",
                  discount: toNumber(order.discountAmount),
                  deliveryCharge: toNumber(order.shippingCost),
                  notes: order.internalNotes ?? "",
                  items: order.items.map((i) => ({ variantId: i.variantId, label: i.productTitleSnapshot, qty: i.qty, unitPrice: toNumber(i.unitPrice), isPreorder: i.isPreorder })),
                }}
              />
            )}
          </div>
        </Panel>

        <div>
          <Panel title="Customer">
            {recorded ? (
              <span className="font-label mb-2 inline-block px-2 py-0.5 text-[11px] tracking-[0.8px] text-cyan">
                RECORDED SALE — MADE OUTSIDE THE WEBSITE
              </span>
            ) : order.customer ? (
              <span className="font-label mb-2 inline-block px-2 py-0.5 text-[11px] tracking-[0.8px] text-lime">
                HAS ACCOUNT
              </span>
            ) : (
              <span className="font-label mb-2 inline-block px-2 py-0.5 text-[11px] tracking-[0.8px] text-muted-2">
                GUEST ORDER — NO ACCOUNT
              </span>
            )}
            <div className="flex items-center gap-3">
              {order.customer && (
                <Avatar src={order.customer.avatarUrl} name={order.shippingFullName} email={order.email} size={40} />
              )}
              <p className="text-sm text-muted">
                {order.shippingFullName}
                {order.email && ` · ${order.email}`}
                {order.phone && ` · ${order.phone}`}
                <br />
                {recorded
                  ? order.shippingLine1 || "No address recorded"
                  : `${order.shippingLine1}, ${order.shippingArea}, ${order.shippingDistrict} ${order.shippingPostcode}`}
                {recorded && order.recordedBy && (
                  <>
                    <br />
                    <span className="text-[12px] text-muted-2">Recorded by {order.recordedBy}</span>
                  </>
                )}
              </p>
            </div>
            {order.customer && (
              <Link href={`/admin/customers/${order.customer.id}`} className="text-cyan mt-2 inline-block text-sm">
                View customer →
              </Link>
            )}
          </Panel>
          <Panel title="Timeline" className="mt-4.5">
            <OrderTimeline status={order.status} payment={pay} />
            {trackingText(order.trackingCourier, order.trackingRef) && (
              <p className="mt-3 text-[13px] text-muted">{trackingText(order.trackingCourier, order.trackingRef)}</p>
            )}
          </Panel>
          <Panel title="History" className="mt-4.5">
            {order.events.length === 0 ? (
              <p className="text-[13px] text-muted-2">Nothing yet — every stage change and advance is listed here, with who did it.</p>
            ) : (
              <ol className="space-y-2.5">
                {order.events.map((e) => (
                  <li key={e.id} className="border-l-2 border-lime/60 pl-3">
                    <p className="text-sm">{e.title}</p>
                    <p className="text-[12px] text-muted">
                      {formatDhaka(e.createdAt)} · {e.actor}
                      {hasEmail && (e.emailed ? <span className="text-lime"> · customer emailed ✓</span> : <span className="text-muted-2"> · customer not emailed</span>)}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
          {hasEmail && (
            <Panel title="Emails to the customer" className="mt-4.5">
              {emails.length === 0 ? (
                <p className="text-[13px] text-muted-2">None yet.</p>
              ) : (
                <ul className="space-y-2.5">
                  {emails.map((m) => (
                    <li key={m.id} className="text-sm">
                      <p>{m.subject}</p>
                      <p className="text-[12px] text-muted">
                        {formatDhaka(m.sentAt)} ·{" "}
                        {m.delivery === "SENT" ? (
                          <span className="text-lime">sent</span>
                        ) : m.delivery === "FAILED" ? (
                          <span className="text-error">failed{m.deliveryError ? ` — ${m.deliveryError}` : ""}</span>
                        ) : (
                          <span title="Recorded only — no email provider was connected">recorded, not sent</span>
                        )}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {admin.role === "ADMIN" && (
                <p className="mt-3 text-[12px] text-muted-2">
                  <Link href="/admin/emails" className="text-cyan hover:underline">All emails →</Link>
                </p>
              )}
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
