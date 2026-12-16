import "server-only";
import { formatTaka, toNumber } from "@/lib/money";
import { receiptAddressLines } from "@/lib/order-address";
import { ADMIN_STATUS_LABEL } from "@/lib/order-status";
import { paymentView, stageOfStatus, type PaymentView } from "@/lib/order-stages";
import { DEFAULT_RECEIPT_SETTINGS, fillReceiptText, receiptTextVars, type ReceiptSettings } from "@/lib/receipt-settings";
import type { Order, OrderItem } from "@/generated/prisma/client";
import type { StoreInfo } from "@/lib/store-settings";

/** Builds the {placeholder} values the message templates (src/lib/message-templates.ts) are rendered with. */

export type OrderWithItems = Order & { items: OrderItem[] };

const PAYMENT_METHOD_LABEL: Record<string, string> = {
  COD: "Cash on delivery",
  BKASH: "bKash",
  SSLCOMMERZ: "Card / mobile banking",
};

/** How a sale recorded by hand was paid (Finance → Sales → Record a sale). */
const RECORDED_METHOD_LABEL: Record<string, string> = {
  CASH: "Cash",
  BKASH: "bKash",
  BANK: "Bank transfer",
  CARD: "Card",
  OTHER: "Other",
};

/**
 * The payment method as a customer reads it — for a sale recorded by hand, how it is actually paid rather than its
 * placeholder. Cash that hasn't been handed over yet is cash on delivery, and says so exactly as the website's does, so
 * the same order reads the same in its emails and receipts whichever way it was placed; once it is paid it is just "Cash".
 */
export function paymentMethodLabel(order: Pick<Order, "source" | "recordedMethod" | "paymentMethod" | "paymentStatus" | "status">): string {
  if (order.source === "RECORDED" && order.recordedMethod) {
    const paid = order.paymentStatus === "PAID" || order.status === "DELIVERED";
    if (order.recordedMethod === "CASH" && !paid) return PAYMENT_METHOD_LABEL.COD;
    return RECORDED_METHOD_LABEL[order.recordedMethod] ?? order.recordedMethod;
  }
  return PAYMENT_METHOD_LABEL[order.paymentMethod] ?? order.paymentMethod;
}

const PAYMENT_STATUS_LABEL: Record<string, string> = {
  PENDING: "Pending",
  PAID: "Paid",
  FAILED: "Failed",
  REFUNDED: "Refunded",
};

/** What has been paid, worked out from the order (see paymentView) — the same answer the pages and receipts give. */
export function orderPayment(order: Order): PaymentView {
  return paymentView({
    status: order.status,
    paymentStatus: order.paymentStatus,
    paymentMethod: order.paymentMethod,
    recordedMethod: order.source === "RECORDED" ? order.recordedMethod : null,
    total: toNumber(order.total),
    advanceAmount: toNumber(order.advanceAmount),
  });
}

/** "Paid" once everything is covered (delivered, or paid in full up front), "Advance paid" with an advance, else the stored state. */
export function paymentStatusLabel(order: Order): string {
  const pay = orderPayment(order);
  if (pay.paidInFull) return "Paid";
  if (pay.hasAdvance && stageOfStatus(order.status) !== null) return "Advance paid";
  return PAYMENT_STATUS_LABEL[order.paymentStatus] ?? order.paymentStatus;
}

const SHIPPING_ZONE_LABEL: Record<string, string> = {
  INSIDE_DHAKA: "Inside Dhaka",
  OUTSIDE_DHAKA: "Outside Dhaka",
};

const PREORDER_NOTE = "Preorder Now and Our Sales Agent Will Reach Out.";

/** Every date in a message is shown in Dhaka time — the team and the customers are there, and a
 * server clock (UTC on Vercel) would put "Order placed 08:03" on an order placed at 14:03. */
export function formatDhaka(date: Date): string {
  return date.toLocaleString("en-GB", {
    timeZone: "Asia/Dhaka",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** "2x Crown Jeans & 1 more item" — the one-liner subject lines and short summaries use. */
export function summarizeItems(items: Pick<OrderItem, "qty" | "productTitleSnapshot">[]): string {
  if (items.length === 0) return "your order";
  if (items.length <= 2) return items.map((i) => `${i.qty}x ${i.productTitleSnapshot}`).join(", ");
  const [first] = items;
  const restCount = items.length - 1;
  return `${first.qty}x ${first.productTitleSnapshot} & ${restCount} more item${restCount === 1 ? "" : "s"}`;
}

/** One bullet per line: quantity, product, size/colour and price. */
export function itemsList(items: OrderItem[]): string {
  if (items.length === 0) return "—";
  return items
    .map((i) => {
      const unit = formatTaka(toNumber(i.unitPrice));
      const line = formatTaka(toNumber(i.lineTotal));
      return `• ${i.qty} × ${i.productTitleSnapshot} (${i.variantLabelSnapshot}) — ${
        i.qty > 1 ? `${unit} each = ${line}` : line
      }${i.isPreorder ? " [preorder]" : ""}`;
    })
    .join("\n");
}

/** The delivery address over two lines, from the parts that are filled in (a sale recorded by hand keeps it all in one line). */
export function shippingAddressText(order: Order): string {
  return receiptAddressLines(order).join("\n") || "—";
}

/**
 * A plain-text receipt — emails here are text-only, so this is the itemised receipt that travels in the body. It uses the
 * receipt's wording and labels (Content CMS → Receipt), and ends with the owner's extra note when there is one.
 */
export function receiptText(
  order: OrderWithItems,
  storeName: string,
  settings: ReceiptSettings = DEFAULT_RECEIPT_SETTINGS,
  store?: StoreInfo,
): string {
  const L = settings.labels;
  const words = receiptTextVars(store ?? { name: storeName, email: "", phone: "", address: "" }, order.number);
  const discount = toNumber(order.discountAmount);
  const shipping = toNumber(order.shippingCost);
  const lines = [
    `${settings.title.toUpperCase()} — ${storeName}`,
    `${L.order} #${order.number} · ${formatDhaka(order.createdAt)}`,
    `${L.payment}: ${paymentMethodLabel(order)} · ${paymentStatusLabel(order)}`,
    "",
    "ITEMS",
    itemsList(order.items),
    "",
    `${L.subtotal}: ${formatTaka(toNumber(order.subtotal))}`,
  ];
  if (order.discountCode) {
    lines.push(
      discount > 0
        ? `${L.coupon} ${order.discountCode}: −${formatTaka(discount)}`
        : `${L.coupon} ${order.discountCode}: free delivery`,
    );
  }
  // (A sale recorded by hand says the delivery fee without an area: its area was a placeholder on older sales, and the receipts leave it out.)
  const area = order.source === "RECORDED" ? L.deliveryFee : `${L.deliveryFee} (${SHIPPING_ZONE_LABEL[order.shippingZone] ?? order.shippingZone})`;
  lines.push(`${area}: ${shipping === 0 ? "Free" : formatTaka(shipping)}`, `${L.total.toUpperCase()}: ${formatTaka(toNumber(order.total))}`);
  // An advance shows what has come in and what is left; a paid order says so. (An unpaid order with
  // no advance stays as it was — its Payment line above already says it is due on delivery.)
  const pay = orderPayment(order);
  if (pay.hasAdvance) {
    lines.push(`${L.advancePaid}: ${formatTaka(pay.advance)}${order.advancePaidAt ? ` (${formatDhaka(order.advancePaidAt)})` : ""}`);
  }
  if (pay.paidInFull) lines.push(L.paidInFull.toUpperCase());
  else if (pay.hasAdvance) lines.push(`${L.balanceDue.toUpperCase()}: ${formatTaka(pay.balanceDue)}`);
  const preorderNote = fillReceiptText(settings.preorderNote, words);
  if (order.isPreorder && preorderNote) lines.push("", preorderNote);
  const note = fillReceiptText(settings.note, words);
  if (note) lines.push("", note);
  return lines.join("\n");
}

/** Everything an order-related template can refer to. Extra keys are harmless — each template only
 * uses (and the editor only allows) the placeholders it declares. */
export function orderVars(
  order: OrderWithItems,
  ctx: { origin: string; store: StoreInfo; /** The receipt's wording — left out, the original wording is used. */ receipt?: ReceiptSettings },
): Record<string, string> {
  const pay = orderPayment(order);
  return {
    orderNumber: order.number,
    orderDate: formatDhaka(order.createdAt),
    orderStatus: ADMIN_STATUS_LABEL[order.status],
    paymentMethod: paymentMethodLabel(order),
    paymentStatus: paymentStatusLabel(order),
    advancePaid: pay.hasAdvance ? formatTaka(pay.advance) : "—",
    balanceDue: formatTaka(pay.balanceDue),
    paymentSummary: pay.summary,
    advanceDate: order.advancePaidAt ? formatDhaka(order.advancePaidAt) : "—",
    items: itemsList(order.items),
    itemsSummary: summarizeItems(order.items),
    subtotal: formatTaka(toNumber(order.subtotal)),
    discount: formatTaka(toNumber(order.discountAmount)),
    couponCode: order.discountCode ?? "—",
    shippingCost: formatTaka(toNumber(order.shippingCost)),
    total: formatTaka(toNumber(order.total)),
    shippingAddress: shippingAddressText(order),
    shippingZone: order.source === "RECORDED" ? "—" : (SHIPPING_ZONE_LABEL[order.shippingZone] ?? order.shippingZone),
    location: [order.shippingArea, order.shippingDistrict].map((p) => p.trim()).filter(Boolean).join(", ") || "—",
    preorderNote: order.isPreorder ? PREORDER_NOTE : "",
    nextSteps: order.isPreorder ? PREORDER_NOTE : "We'll email you when it ships.",
    receipt: receiptText(order, ctx.store.name, ctx.receipt, ctx.store),
    // A sale recorded by hand has no page on the site (those lookups only find website orders), so its link is the shop itself.
    orderUrl: order.source === "RECORDED" ? ctx.origin : `${ctx.origin}/order/${order.number}`,
    adminOrderUrl: `${ctx.origin}/admin/orders/${order.id}`,
    receiptUrl: `${ctx.origin}/admin/orders/${order.id}/receipt`,
    courier: order.trackingCourier ?? "—",
    trackingRef: order.trackingRef ?? "—",
    // Only the parts there are: a sale recorded by hand can ship with no courier details at all.
    trackingLine: [order.trackingCourier && `Courier: ${order.trackingCourier}`, order.trackingRef && `Tracking ref: ${order.trackingRef}`].filter(Boolean).join(" · "),
    customerName: order.shippingFullName,
    customerEmail: order.email,
    customerPhone: order.phone,
    accountType: order.customerId ? "Registered customer" : "Guest checkout",
  };
}
