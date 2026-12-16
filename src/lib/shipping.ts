import type { ShippingRates } from "@/lib/store-settings";

export type ShippingZoneKey = keyof ShippingRates;

/** The most a delivery fee can be set to. */
export const MAX_DELIVERY_FEE = 100_000;

/**
 * Checks a delivery fee typed in Settings → Delivery. `label` is the zone's name, for the message. A fee of 0 is
 * allowed (free delivery); a blank box is not — it would be a mistake, not a choice. At most two decimals.
 */
export function parseDeliveryFee(label: string, raw: unknown): { ok: true; fee: number } | { ok: false; error: string } {
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  if (text === "") return { ok: false, error: `Enter the delivery fee for ${label} (0 for free delivery).` };
  const n = Number(text);
  if (!Number.isFinite(n)) return { ok: false, error: `The delivery fee for ${label} must be a number.` };
  if (n < 0) return { ok: false, error: `The delivery fee for ${label} can't be negative.` };
  if (n > MAX_DELIVERY_FEE) return { ok: false, error: `The delivery fee for ${label} can't be more than ৳${MAX_DELIVERY_FEE.toLocaleString("en-US")}.` };
  if (Math.abs(Math.round(n * 100) - n * 100) > 1e-6) return { ok: false, error: `Use at most two decimals for the delivery fee for ${label}.` };
  return { ok: true, fee: Math.round(n * 100) / 100 };
}

type DeliveryOverride = {
  deliveryChargeInsideDhaka: number | null;
  deliveryChargeOutsideDhaka: number | null;
};

/**
 * The one place both checkout.ts (authoritative charge) and CheckoutView.tsx (what the customer
 * sees before paying) compute an order's shipping cost from — so the number shown always matches
 * the number charged. A product can override the store's flat per-zone rate (store-settings.ts);
 * when a cart mixes several such products, the highest override applies (they ship as one
 * shipment, so the largest single-product cost is what the delivery actually costs). Falls back
 * to the store default when nothing in the cart sets an override for this zone.
 */
export function resolveShippingCost(lines: DeliveryOverride[], zone: ShippingZoneKey, rates: ShippingRates): number {
  const key = zone === "INSIDE_DHAKA" ? "deliveryChargeInsideDhaka" : "deliveryChargeOutsideDhaka";
  const overrides = lines.map((l) => l[key]).filter((v): v is number => v != null);
  if (overrides.length === 0) return rates[zone].cost;
  return Math.max(...overrides);
}
