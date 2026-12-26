import "server-only";
import { createHash } from "node:crypto";
import { cookies, headers } from "next/headers";
import { after } from "next/server";
import type { Order, OrderItem } from "@/generated/prisma/client";
import { toNumber } from "@/lib/money";
import { META_CURRENCY, type MetaBrowserEvent } from "@/lib/meta-events";

/**
 * Meta's Conversions API: the store tells Meta about what shoppers do (views a product, adds to bag, starts
 * checkout, buys) from the SERVER, so ad blockers and browsers that drop third-party cookies can't hide it.
 * The browser Pixel (components/analytics/MetaPixel.tsx) sends the same events with the same event_id, and Meta
 * keeps one of each pair — together they are what Meta recommends.
 *
 * Switched on by two environment variables (Vercel → Settings → Environment Variables; never stored in code or the
 * database — the access token is a secret):
 *   META_PIXEL_ID             the Dataset / Pixel ID from Events Manager
 *   META_CAPI_ACCESS_TOKEN    the token generated under Settings → Conversions API → Generate access token
 * Optional:
 *   META_CAPI_TEST_EVENT_CODE the "Test events" code, so events show under Events Manager → Test events
 *   META_API_VERSION          Graph API version (default below)
 *   META_GRAPH_URL            only for tests: a stand-in for https://graph.facebook.com
 *
 * Everything here is best-effort: a failed send is logged (never with the token) and NEVER fails the order, the page
 * or the request that triggered it. With the variables unset nothing is sent and nothing changes.
 */

const DEFAULT_API_VERSION = "v23.0";
const SEND_TIMEOUT_MS = 4000;

export type MetaConfig = { pixelId: string; token: string; testEventCode: string | null; apiVersion: string; graphUrl: string };

/** The Conversions API settings, or null when it isn't set up (both the ID and the token are needed). */
export function metaConfig(): MetaConfig | null {
  const pixelId = process.env.META_PIXEL_ID?.trim();
  const token = process.env.META_CAPI_ACCESS_TOKEN?.trim();
  if (!pixelId || !token || !/^\d{6,20}$/.test(pixelId)) return null;
  return {
    pixelId,
    token,
    testEventCode: process.env.META_CAPI_TEST_EVENT_CODE?.trim() || null,
    apiVersion: process.env.META_API_VERSION?.trim() || DEFAULT_API_VERSION,
    graphUrl: (process.env.META_GRAPH_URL?.trim() || "https://graph.facebook.com").replace(/\/$/, ""),
  };
}

/** The Pixel ID for the browser Pixel, when Meta is set up — the page needs only this, never the token. */
export function metaPixelId(): string | null {
  const id = process.env.META_PIXEL_ID?.trim();
  return id && /^\d{6,20}$/.test(id) ? id : null;
}

// ---------------------------------------------------------------------------------------------- hashing

const sha256 = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

/** Meta wants these personal details lower-cased, tidied as below, then SHA-256 hashed — never sent in the clear. */
export function hashEmail(email: string | null | undefined): string | undefined {
  const v = email?.trim().toLowerCase();
  return v ? sha256(v) : undefined;
}

/** Digits only, with the country code: a Bangladeshi 01712-345678 becomes 8801712345678. */
export function normalizePhone(phone: string | null | undefined): string | undefined {
  let d = (phone ?? "").replace(/\D/g, "");
  if (!d) return undefined;
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("880")) return d;
  if (d.startsWith("0") && d.length === 11) return `880${d.slice(1)}`;
  if (d.length === 10 && d.startsWith("1")) return `880${d}`;
  return d;
}
export function hashPhone(phone: string | null | undefined): string | undefined {
  const v = normalizePhone(phone);
  return v ? sha256(v) : undefined;
}

/** A name part: lower-case, no punctuation or spaces (any script — Bangla names stay as they are). */
function hashText(value: string | null | undefined, keep: RegExp): string | undefined {
  const v = (value ?? "").trim().toLowerCase().replace(keep, "");
  return v ? sha256(v) : undefined;
}
const NOT_NAME = /[\p{P}\p{S}\p{Z}\p{C}\d]/gu;
const NOT_LETTER = /[^\p{L}\p{M}]/gu;
const NOT_ZIP = /[^\p{L}\p{N}]/gu;

export function splitName(fullName: string | null | undefined): { first?: string; last?: string } {
  const parts = (fullName ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return {};
  return parts.length === 1 ? { first: parts[0] } : { first: parts[0], last: parts[parts.length - 1] };
}

export type MetaPerson = {
  email?: string | null;
  phone?: string | null;
  fullName?: string | null;
  city?: string | null;
  postcode?: string | null;
  country?: string | null;
  /** A stable id of the person on this site (the customer's id) — hashed. */
  externalId?: string | null;
};

export type MetaRequestInfo = { ip?: string; userAgent?: string; fbp?: string; fbc?: string };

type UserData = Record<string, string | string[]>;

/** Meta's `user_data`: hashed details where we have them, plus the browser's own ids so a purchase can be tied to the ad click. */
export function buildUserData(person: MetaPerson, req: MetaRequestInfo): UserData {
  const { first, last } = splitName(person.fullName);
  const country = /bangladesh|^bd$/i.test((person.country ?? "").trim()) ? "bd" : undefined;
  const list = (v: string | undefined) => (v ? [v] : undefined);
  const u: Record<string, string | string[] | undefined> = {
    em: list(hashEmail(person.email)),
    ph: list(hashPhone(person.phone)),
    fn: list(hashText(first, NOT_NAME)),
    ln: list(hashText(last, NOT_NAME)),
    ct: list(hashText(person.city, NOT_LETTER)),
    zp: list(hashText(person.postcode, NOT_ZIP)),
    country: list(country && sha256(country)),
    external_id: list(person.externalId?.trim() ? sha256(person.externalId.trim()) : undefined),
    client_ip_address: req.ip && req.ip !== "unknown" ? req.ip : undefined,
    client_user_agent: req.userAgent?.slice(0, 500),
    fbp: req.fbp,
    fbc: req.fbc,
  };
  return Object.fromEntries(Object.entries(u).filter(([, v]) => v !== undefined)) as UserData;
}

// ---------------------------------------------------------------------------------------------- events

export type MetaEvent = {
  event_name: string;
  event_time: number;
  event_id: string;
  event_source_url?: string;
  action_source: "website";
  user_data: UserData;
  custom_data?: Record<string, unknown>;
};

export type SendResult = { ok: true; received: number } | { ok: false; reason: string };

/**
 * Sends events to Meta. Never throws: any failure (not set up, no answer, Meta refusing) comes back as `{ ok: false }`
 * and is logged without the token.
 */
export async function sendMetaEvents(events: MetaEvent[]): Promise<SendResult> {
  const cfg = metaConfig();
  if (!cfg) return { ok: false, reason: "not set up" };
  if (events.length === 0) return { ok: true, received: 0 };
  try {
    const res = await fetch(`${cfg.graphUrl}/${cfg.apiVersion}/${cfg.pixelId}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // The token travels in the request body, never in the address (addresses end up in logs).
      body: JSON.stringify({ data: events, access_token: cfg.token, ...(cfg.testEventCode ? { test_event_code: cfg.testEventCode } : {}) }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      cache: "no-store",
    });
    const body = (await res.json().catch(() => null)) as { events_received?: number; error?: { message?: string; code?: number } } | null;
    if (!res.ok) {
      const why = `Meta answered ${res.status}${body?.error?.message ? `: ${body.error.message}` : ""}`;
      console.warn(`[meta-capi] ${events.map((e) => e.event_name).join(", ")} not accepted — ${why}`);
      return { ok: false, reason: why };
    }
    return { ok: true, received: body?.events_received ?? events.length };
  } catch (e) {
    const why = e instanceof Error ? e.name : "error";
    console.warn(`[meta-capi] ${events.map((e) => e.event_name).join(", ")} not sent — ${why}`);
    return { ok: false, reason: why };
  }
}

/** The event id a purchase is sent under — the browser Pixel uses the very same one so Meta counts the order once. */
export const purchaseEventId = (orderNumber: string): string => `purchase-${orderNumber}`;

type OrderForMeta = Pick<
  Order,
  "number" | "email" | "phone" | "total" | "createdAt" | "customerId" | "shippingFullName" | "shippingDistrict" | "shippingPostcode" | "shippingCountry"
> & { items: Pick<OrderItem, "productId" | "qty" | "unitPrice">[] };

/** The Purchase event for a website order. Value is what the customer pays (items + delivery − coupon), in Taka. */
export function purchaseEvent(order: OrderForMeta, req: MetaRequestInfo, sourceUrl: string): MetaEvent {
  const items = order.items.filter((i) => i.productId);
  return {
    event_name: "Purchase",
    event_time: Math.floor(order.createdAt.getTime() / 1000),
    event_id: purchaseEventId(order.number),
    event_source_url: sourceUrl,
    action_source: "website",
    user_data: buildUserData(
      {
        email: order.email,
        phone: order.phone,
        fullName: order.shippingFullName,
        city: order.shippingDistrict,
        postcode: order.shippingPostcode,
        country: order.shippingCountry,
        externalId: order.customerId,
      },
      req,
    ),
    custom_data: {
      currency: META_CURRENCY,
      value: toNumber(order.total),
      order_id: order.number,
      content_type: "product",
      content_ids: [...new Set(items.map((i) => i.productId as string))],
      contents: items.map((i) => ({ id: i.productId as string, quantity: i.qty, item_price: toNumber(i.unitPrice) })),
      num_items: order.items.reduce((n, i) => n + i.qty, 0),
    },
  };
}

// ---------------------------------------------------------------------------------------------- the request it came from

/** What the browser's request tells Meta: its address, its browser, and the Pixel's cookies (_fbp, and _fbc once an ad was clicked). */
export async function requestMetaInfo(): Promise<MetaRequestInfo> {
  try {
    const [h, c] = await Promise.all([headers(), cookies()]);
    const ip = h.get("x-real-ip")?.trim() || h.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined;
    return {
      ip: ip?.slice(0, 64),
      userAgent: h.get("user-agent") ?? undefined,
      fbp: cleanCookie(c.get("_fbp")?.value),
      fbc: cleanCookie(c.get("_fbc")?.value),
    };
  } catch {
    return {}; // no request around (a script, a payment gateway's server-to-server call)
  }
}

const cleanCookie = (v: string | undefined): string | undefined => (v && /^[\w.\-]{1,200}$/.test(v) ? v : undefined);

/**
 * Runs `work` after the response has gone out (so the shopper never waits on Meta); where that isn't possible
 * (no request around) it just runs it now. Errors are swallowed — see the note at the top.
 */
export function afterResponse(work: () => Promise<unknown>): Promise<void> | void {
  const safe = () => work().catch((e) => console.warn("[meta-capi] unexpected error", e instanceof Error ? e.message : e));
  try {
    after(safe);
  } catch {
    return safe().then(() => undefined);
  }
}

/** Tells Meta about a website order — called where the order's confirmation emails are sent, so it fires exactly when an order counts as placed. */
export function reportPurchase(order: OrderForMeta, origin: string, req: MetaRequestInfo): Promise<void> | void {
  if (!metaConfig()) return;
  return afterResponse(async () => {
    await sendMetaEvents([purchaseEvent(order, req, `${origin}/order/${order.number}`)]);
  });
}

// ---------------------------------------------------------------------------------------------- browser-reported events

/** An event the browser reported through /api/meta/event (the same event the Pixel sent, with the same id). */
export function browserEvent(e: MetaBrowserEvent, person: MetaPerson, req: MetaRequestInfo): MetaEvent {
  return {
    event_name: e.name,
    event_time: Math.floor(Date.now() / 1000),
    event_id: e.eventId,
    event_source_url: e.sourceUrl,
    action_source: "website",
    user_data: buildUserData(person, req),
    custom_data: {
      currency: META_CURRENCY,
      ...(e.value !== undefined ? { value: e.value } : {}),
      ...(e.contentName ? { content_name: e.contentName } : {}),
      content_type: "product",
      ...(e.contents.length ? { content_ids: [...new Set(e.contents.map((c) => c.id))], contents: e.contents.map((c) => ({ id: c.id, quantity: c.quantity, item_price: c.itemPrice })) } : {}),
      ...(e.numItems !== undefined ? { num_items: e.numItems } : {}),
    },
  };
}
