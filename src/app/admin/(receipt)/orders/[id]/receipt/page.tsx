import { requireAdminPage } from "@/lib/admin-guard";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { formatTaka, toNumber } from "@/lib/money";
import { getStoreInfo } from "@/lib/store-settings";
import { receiptAddressLines } from "@/lib/order-address";
import { CUSTOMER_STATUS_SHORT } from "@/lib/order-status";
import { formatDhaka, orderPayment, paymentMethodLabel, paymentStatusLabel } from "@/lib/message-vars";
import { getReceiptLook } from "@/lib/receipt-config";
import type { ReceiptSheetData } from "@/lib/receipt-view";
import { ReceiptSheet } from "@/components/admin/ReceiptSheet";
import { ReceiptToolbar } from "@/components/admin/PrintButton";

type Props = { params: Promise<{ id: string }> };

const SHIPPING_ZONE_LABEL: Record<string, string> = {
  INSIDE_DHAKA: "Inside Dhaka",
  OUTSIDE_DHAKA: "Outside Dhaka",
};

export default async function OrderReceiptPage({ params }: Props) {
  await requireAdminPage("orders");
  const { id } = await params;
  const [order, store, look] = await Promise.all([
    db.order.findUnique({ where: { id }, include: { items: true } }),
    getStoreInfo(),
    getReceiptLook(),
  ]);
  if (!order) notFound();
  const pay = orderPayment(order);
  const discount = toNumber(order.discountAmount);

  const data: ReceiptSheetData = {
    store,
    settings: look.settings,
    logoUrl: look.logoUrl,
    number: order.number,
    issuedAt: formatDhaka(order.createdAt),
    statusLabel: CUSTOMER_STATUS_SHORT[order.status],
    paymentLabel: `${paymentMethodLabel(order)} · ${paymentStatusLabel(order)}`,
    customerName: order.shippingFullName,
    email: order.email,
    phone: order.phone,
    addressLines: receiptAddressLines(order),
    // (A sale recorded by hand has no delivery area — its zone is only a placeholder.)
    zoneLabel: order.source !== "RECORDED" ? (SHIPPING_ZONE_LABEL[order.shippingZone] ?? order.shippingZone) : null,
    items: order.items.map((item) => ({
      id: item.id,
      title: item.productTitleSnapshot,
      variant: item.variantLabelSnapshot,
      qty: item.qty,
      unitPrice: formatTaka(toNumber(item.unitPrice)),
      lineTotal: formatTaka(toNumber(item.lineTotal)),
      isPreorder: item.isPreorder,
    })),
    subtotal: formatTaka(toNumber(order.subtotal)),
    coupon:
      discount > 0 || order.discountCode
        ? { code: order.discountCode, value: discount > 0 ? `-${formatTaka(discount)}` : "Free delivery" }
        : null,
    deliveryFee: formatTaka(toNumber(order.shippingCost)),
    total: formatTaka(toNumber(order.total)),
    advance: pay.hasAdvance
      ? {
          dateLabel: order.advancePaidAt
            ? order.advancePaidAt.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Dhaka" })
            : null,
          amount: `-${formatTaka(pay.advance)}`,
        }
      : null,
    settlement: pay.paidInFull
      ? { kind: "paid", amount: formatTaka(pay.total) }
      : pay.hasAdvance
        ? { kind: "balance", amount: formatTaka(pay.balanceDue) }
        : null,
    isPreorder: order.isPreorder,
  };

  return (
    <div className="print-sheet bg-paper text-ink min-h-screen px-5 py-10 print:p-0">
      <ReceiptToolbar backHref={`/admin/orders/${order.id}`} />
      <ReceiptSheet data={data} />
    </div>
  );
}
