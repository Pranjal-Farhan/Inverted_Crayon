import type { StoreInfo } from "@/lib/store-info-defaults";
import type { ReceiptSettings } from "@/lib/receipt-settings";

/**
 * Everything the printable receipt shows, already worked out and formatted: the page builds it from a real
 * order, the Content CMS preview builds it from a made-up one — and both draw it with the same component
 * (components/admin/ReceiptSheet.tsx), so what the owner previews is what the page prints.
 */
export type ReceiptSheetData = {
  store: StoreInfo;
  settings: ReceiptSettings;
  /** The uploaded logo to show instead of the drawn monogram (only set when the receipt is set to use it and there is one). */
  logoUrl: string | null;
  number: string;
  issuedAt: string;
  statusLabel: string;
  paymentLabel: string;
  customerName: string;
  email: string;
  phone: string;
  addressLines: string[];
  /** "Inside Dhaka" / "Outside Dhaka"; null for a sale recorded by hand (it has no delivery area). */
  zoneLabel: string | null;
  items: { id: string; title: string; variant: string; qty: number; unitPrice: string; lineTotal: string; isPreorder: boolean }[];
  subtotal: string;
  coupon: { code: string | null; value: string } | null;
  deliveryFee: string;
  total: string;
  advance: { dateLabel: string | null; amount: string } | null;
  /** Paid in full, or what is left to pay once an advance is in; null when neither applies. */
  settlement: { kind: "paid"; amount: string } | { kind: "balance"; amount: string } | null;
  isPreorder: boolean;
};

export type SampleKind = "advance" | "paid" | "preorder";

/** A made-up order for the preview — an advance with a coupon by default, so every label has something beside it. */
export function sampleReceiptData(store: StoreInfo, settings: ReceiptSettings, logoUrl: string | null, kind: SampleKind): ReceiptSheetData {
  const preorder = kind === "preorder";
  return {
    store,
    settings,
    logoUrl,
    number: "IC-20261215-123456",
    issuedAt: "15 Dec 2026, 14:03",
    statusLabel: kind === "paid" ? "Paid" : "Order placed",
    paymentLabel: kind === "paid" ? "bKash · Paid" : "Cash on delivery · Advance paid",
    customerName: "Nadia Rahman",
    email: "nadia@example.com",
    phone: "+880 1712-345678",
    addressLines: ["House 12, Road 5, Dhanmondi", "Dhaka, Dhaka"],
    zoneLabel: "Inside Dhaka",
    items: [
      { id: "1", title: "Crown Straight Jeans", variant: "M / Black", qty: 2, unitPrice: "৳1,050", lineTotal: "৳2,100", isPreorder: false },
      { id: "2", title: "Marker Logo Hoodie", variant: "L / Lime", qty: 1, unitPrice: "৳2,450", lineTotal: "৳2,450", isPreorder: preorder },
    ],
    subtotal: "৳4,550",
    coupon: { code: "INVERT10", value: "-৳150" },
    deliveryFee: "৳85",
    total: "৳4,485",
    advance: kind === "paid" ? null : { dateLabel: "15 Dec 2026", amount: "-৳1,000" },
    settlement: kind === "paid" ? { kind: "paid", amount: "৳4,485" } : { kind: "balance", amount: "৳3,485" },
    isPreorder: preorder,
  };
}
