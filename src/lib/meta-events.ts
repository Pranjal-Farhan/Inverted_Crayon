/**
 * The events the browser reports (Meta Pixel + the Conversions API relay at /api/meta/event). Client-safe: the browser
 * builds them, the relay route checks them (src/lib/meta-events-schema.ts). Purchase is not here on purpose — it is sent
 * from the server when the order is placed (src/lib/meta-capi.ts); the browser only repeats it so Meta can match them.
 */
export const META_CURRENCY = "BDT";

export const META_BROWSER_EVENTS = ["ViewContent", "AddToCart", "InitiateCheckout"] as const;
export type MetaBrowserEventName = (typeof META_BROWSER_EVENTS)[number];

export type MetaContent = { id: string; quantity: number; itemPrice: number };

/** What the browser sends to the relay: one id per event, made in the browser and given to both the Pixel and the server, so Meta counts it once. */
export type MetaBrowserEvent = {
  name: MetaBrowserEventName;
  eventId: string;
  sourceUrl?: string;
  value?: number;
  contentName?: string;
  numItems?: number;
  contents: MetaContent[];
};

/** Was this order made just now? (The "Order placed" page only repeats the purchase to the Pixel for an order made in the last half hour.) */
export function isFreshOrder(createdAt: Date, windowMs = 30 * 60 * 1000): boolean {
  return Date.now() - createdAt.getTime() < windowMs;
}
