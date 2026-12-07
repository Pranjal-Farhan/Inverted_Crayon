/**
 * The homepage "Featured drop" section (ContentBlock `home_featured_drop`).
 *
 * `productId` is the product the owner picked; with none picked the section shows the newest
 * product. `enabled` is the owner's on/off switch: when it is off the whole section is left off
 * the homepage. A block saved before the switch existed has no `enabled`, which counts as on, so
 * nothing disappears from the live site until the owner turns it off.
 */
export type FeaturedDropData = {
  productId: string | null;
  enabled: boolean;
};

export const DEFAULT_FEATURED_DROP: FeaturedDropData = { productId: null, enabled: true };

/** Reads whatever is stored in the block (any shape, including no block at all) into a safe value. */
export function parseFeaturedDrop(raw: unknown): FeaturedDropData {
  const d = (raw && typeof raw === "object" ? raw : {}) as { productId?: unknown; enabled?: unknown };
  return {
    productId: typeof d.productId === "string" && d.productId !== "" ? d.productId : null,
    enabled: d.enabled !== false,
  };
}
