import type { $Enums } from "@/generated/prisma/client";

type OrderStatus = $Enums.OrderStatus;

/** What the admin sees, and what Finance shows. An order goes Placed -> Shipped -> Out for delivery ->
 * Paid (see src/lib/order-stages.ts for what each stage stores and what moving between them does).
 * The stored value is still the OrderStatus enum underneath — PENDING/PAID/PROCESSING all read as
 * "Placed" (an order that hasn't shipped yet), and DELIVERED reads as "Paid": delivered, and the
 * money is in, which is the point a sale counts. */
export const ADMIN_STATUS_LABEL: Record<OrderStatus, string> = {
  PENDING: "Placed",
  PAID: "Placed",
  PROCESSING: "Placed",
  SHIPPED: "Shipped",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Paid",
  CANCELLED: "Cancelled",
  REFUNDED: "Refunded",
  RETURNED: "Returned",
};

/** Short, badge-sized customer-facing label — order list tables, status pills. Same four words the admin uses. */
export const CUSTOMER_STATUS_SHORT: Record<OrderStatus, string> = {
  PENDING: "Placed",
  PAID: "Placed",
  PROCESSING: "Placed",
  SHIPPED: "Shipped",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Paid",
  CANCELLED: "Cancelled",
  REFUNDED: "Refunded",
  RETURNED: "Returned",
};

/** The full sentence shown on an order's own detail/tracking view. */
export const CUSTOMER_STATUS_MESSAGE: Record<OrderStatus, string> = {
  PENDING: "Your Order Has Been Placed. We're Getting It Ready.",
  PAID: "Your Order Has Been Placed. We're Getting It Ready.",
  PROCESSING: "Your Order Has Been Placed. We're Getting It Ready.",
  SHIPPED: "Your Order Has Been Shipped. We Have Emailed You The Delivery Details.",
  OUT_FOR_DELIVERY: "Your Order Is Out For Delivery. Please Keep Your Payment Ready.",
  DELIVERED: "Your Order Has Been Delivered And Paid. Thank You — Enjoy!",
  CANCELLED: "This Order Was Cancelled.",
  REFUNDED: "This Order Was Refunded.",
  RETURNED: "This Order Was Returned.",
};

/** Every OrderItem.variantLabelSnapshot is written as "<size> / <color>" (see checkout.ts) —
 * this is the one place that format is parsed back apart for display, so a future change to how
 * it's written only needs updating here too. Falls back gracefully if the shape is ever
 * unexpected (e.g. very old data), rather than mangling the text. */
export function parseVariantLabel(label: string): { size: string; color: string | null } {
  const parts = label.split(" / ");
  if (parts.length === 2) return { size: parts[0], color: parts[1] };
  return { size: label, color: null };
}

/** The statuses an order can still be cancelled from — while it is still Placed, before it has shipped. */
export const CANCELLABLE_STATUSES = ["PENDING", "PAID", "PROCESSING"] as const;
