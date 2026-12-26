import { after } from "next/server";
import { getCustomerSession } from "@/lib/session";
import { browserEvent, metaConfig, requestMetaInfo, sendMetaEvents } from "@/lib/meta-capi";
import { metaBrowserEventSchema } from "@/lib/meta-events-schema";

/**
 * Where the browser reports shopper actions (viewed a product, added to bag, started checkout) so they can be sent to
 * Meta's Conversions API from here, with the visitor's address, browser and Pixel cookies — the same event, under
 * the same event id, as the Pixel sent. Public, so it checks everything: the post must come from this site, be small and
 * well-formed, and each address is limited to a steady trickle. It always answers 204 with nothing to say.
 */

const MAX_BODY_BYTES = 8 * 1024;
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 90;
const hits = new Map<string, { count: number; resetAt: number }>();

/** A per-instance counter (not the database: this is called on every product view, and a missed count costs nothing). */
function allowed(ip: string): boolean {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (v.resetAt < now) hits.delete(k);
  const h = hits.get(ip);
  if (!h || h.resetAt < now) {
    hits.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  h.count++;
  return h.count <= MAX_PER_WINDOW;
}

const done = () => new Response(null, { status: 204 });

export async function POST(request: Request) {
  if (!metaConfig()) return done(); // Meta isn't set up: nothing to send, nothing to say

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).host !== (request.headers.get("x-forwarded-host") ?? request.headers.get("host"))) return new Response(null, { status: 403 });
    } catch {
      return new Response(null, { status: 403 });
    }
  }
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return new Response(null, { status: 413 });

  const req = await requestMetaInfo();
  if (!allowed(req.ip ?? "unknown")) return new Response(null, { status: 429 });

  let raw: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return new Response(null, { status: 413 });
    raw = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  const parsed = metaBrowserEventSchema.safeParse(raw);
  if (!parsed.success) return new Response(null, { status: 400 });

  const event = parsed.data;
  // A page address from some other site means nothing here — drop it rather than pass it on.
  if (event.sourceUrl) {
    try {
      if (new URL(event.sourceUrl).host !== (request.headers.get("x-forwarded-host") ?? request.headers.get("host"))) event.sourceUrl = undefined;
    } catch {
      event.sourceUrl = undefined;
    }
  }

  // A signed-in customer's details (from their own session) make the match to their Meta account much better.
  const session = await getCustomerSession().catch(() => null);
  const payload = browserEvent(event, { email: session?.email, externalId: session?.customerId }, req);
  after(async () => {
    await sendMetaEvents([payload]);
  });
  return done();
}
