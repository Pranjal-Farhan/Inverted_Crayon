import "server-only";
import { z } from "zod";
import { META_BROWSER_EVENTS } from "@/lib/meta-events";

/** What /api/meta/event accepts — everything is bounded, since anyone on the internet can post to it. */
export const metaBrowserEventSchema = z.object({
  name: z.enum(META_BROWSER_EVENTS),
  eventId: z.string().regex(/^[\w.\-]{8,64}$/),
  sourceUrl: z.string().url().max(500).optional(),
  value: z.number().finite().min(0).max(10_000_000).optional(),
  contentName: z.string().max(200).optional(),
  numItems: z.number().int().min(0).max(1000).optional(),
  contents: z
    .array(z.object({ id: z.string().min(1).max(64), quantity: z.number().int().min(1).max(999), itemPrice: z.number().finite().min(0).max(10_000_000) }))
    .max(50)
    .default([]),
});
