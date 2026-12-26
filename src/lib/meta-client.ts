import { META_CURRENCY, type MetaBrowserEvent, type MetaBrowserEventName, type MetaContent } from "@/lib/meta-events";

/**
 * The browser's half of the Meta setup. The Pixel (fbevents.js) is loaded by components/analytics/MetaPixel.tsx; this
 * file is how the rest of the site reports what shoppers do. Each event gets ONE id, handed to the Pixel (as eventID)
 * and to our own relay (/api/meta/event → Conversions API) — Meta then counts it once, however many ways it arrived.
 * With Meta not set up (no Pixel ID) every function here does nothing.
 */

type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...args: unknown[]) => void; queue: unknown[][]; loaded?: boolean; version?: string; push: unknown };

declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
    /** undefined = MetaPixel hasn't decided yet (events wait); null = Meta isn't set up; a string = the Pixel ID. */
    __metaPixelId?: string | null;
    __metaQueue?: (() => void)[];
  }
}

const RELAY_URL = "/api/meta/event";
const MAX_WAITING = 20;

/** The standard Pixel stub: calls made before fbevents.js has loaded are queued and replayed by it. */
export function ensureFbq(): Fbq {
  if (window.fbq) return window.fbq;
  const fbq = ((...args: unknown[]) => {
    if (fbq.callMethod) fbq.callMethod(...args);
    else fbq.queue.push(args);
  }) as Fbq;
  fbq.queue = [];
  fbq.loaded = true;
  fbq.version = "2.0";
  fbq.push = fbq;
  window.fbq = fbq;
  window._fbq = fbq;
  return fbq;
}

export function newEventId(): string {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c?.randomUUID) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** The Pixel's parameter names for an event's details. */
function pixelParams(e: Pick<MetaBrowserEvent, "value" | "contentName" | "numItems" | "contents">): Record<string, unknown> {
  return {
    currency: META_CURRENCY,
    ...(e.value !== undefined ? { value: e.value } : {}),
    ...(e.contentName ? { content_name: e.contentName } : {}),
    content_type: "product",
    ...(e.contents.length ? { content_ids: [...new Set(e.contents.map((c) => c.id))], contents: e.contents.map((c) => ({ id: c.id, quantity: c.quantity, item_price: c.itemPrice })) } : {}),
    ...(e.numItems !== undefined ? { num_items: e.numItems } : {}),
  };
}

function relay(event: MetaBrowserEvent) {
  try {
    const body = JSON.stringify(event);
    if (navigator.sendBeacon && navigator.sendBeacon(RELAY_URL, new Blob([body], { type: "application/json" }))) return;
    void fetch(RELAY_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
  } catch {
    // reporting is best-effort — never let it disturb the page
  }
}

function whenReady(run: () => void) {
  if (typeof window === "undefined") return;
  if (window.__metaPixelId === undefined) {
    const q = (window.__metaQueue ??= []);
    if (q.length < MAX_WAITING) q.push(run);
    return;
  }
  if (window.__metaPixelId) run();
}

/** Called by MetaPixel once it knows whether Meta is set up: events reported earlier are now sent (or dropped). */
export function resolvePixel(pixelId: string | null) {
  window.__metaPixelId = pixelId;
  const q = window.__metaQueue ?? [];
  window.__metaQueue = [];
  if (pixelId) for (const run of q) run();
}

/** Reports a shopper's action to the Pixel and, with the same id, to the Conversions API. */
export function trackMeta(name: MetaBrowserEventName, details: { value?: number; contentName?: string; numItems?: number; contents?: MetaContent[] }) {
  whenReady(() => {
    const event: MetaBrowserEvent = {
      name,
      eventId: newEventId(),
      sourceUrl: window.location.href.split("#")[0].slice(0, 500),
      contents: details.contents ?? [],
      ...(details.value !== undefined ? { value: Math.round(details.value * 100) / 100 } : {}),
      ...(details.contentName ? { contentName: details.contentName.slice(0, 200) } : {}),
      ...(details.numItems !== undefined ? { numItems: details.numItems } : {}),
    };
    ensureFbq()("track", name, pixelParams(event), { eventID: event.eventId });
    relay(event);
  });
}

/** Tells the Pixel only (the server already told the Conversions API) — used for the purchase on the confirmation page. */
export function trackMetaPixelOnly(name: string, eventId: string, details: { value: number; contents: MetaContent[]; numItems: number }) {
  whenReady(() => {
    ensureFbq()("track", name, pixelParams({ ...details, contentName: undefined }), { eventID: eventId });
  });
}

export function pageView() {
  whenReady(() => ensureFbq()("track", "PageView"));
}
