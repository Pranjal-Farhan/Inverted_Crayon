import { variantPreorderEligible } from "@/lib/product-view";

/**
 * How each size on a sale recorded by hand is recorded — one rule, used by the form (to say what
 * will happen) and by the server (to do it), so the two can't disagree:
 *
 *  STOCK     the size is in stock: its units come off the shelf, as for any sale.
 *  PREORDER  the size is sold out and open to preorder (the website's own rule, variantPreorderEligible):
 *            the line is recorded as a preorder and takes no stock.
 *  SOLD_OUT  sold out, and preorder is switched off for that size: it can't be sold.
 *
 * Editing a sale never changes what it already took: a size the sale holds stock for stays a STOCK line
 * even if the shelf has since run out (those units are with the customer — turning the line into a preorder
 * would "give them back" and overstate the stock, and a size with preorder off would refuse to save at all);
 * a size the sale holds as a preorder stays a PREORDER while its quantity doesn't go up, so changing a
 * discount on a preorder sale whose stock has since arrived doesn't suddenly take stock.
 */
export type LineKind = "STOCK" | "PREORDER" | "SOLD_OUT";

export type VariantState = { stockQty: number; noPreorder: boolean };

/** What a sale already holds, per size: units taken off the shelf, and units recorded as preorders (which took none). */
export type Held = { stock: ReadonlyMap<string, number>; preorder: ReadonlyMap<string, number> };

const NOTHING_HELD: Held = { stock: new Map(), preorder: new Map() };

/** What a saved sale holds, worked out from its lines (a line without a size — an old sale — counts for none). */
export function heldKinds(items: ReadonlyArray<{ variantId: string | null; qty: number; isPreorder: boolean }>): { stock: Map<string, number>; preorder: Map<string, number> } {
  const stock = new Map<string, number>();
  const preorder = new Map<string, number>();
  for (const i of items) {
    if (!i.variantId) continue;
    const into = i.isPreorder ? preorder : stock;
    into.set(i.variantId, (into.get(i.variantId) ?? 0) + i.qty);
  }
  return { stock, preorder };
}

/**
 * `wanted` is the quantity per size on the sale (the same size on two lines counts once, summed);
 * `held` is, when editing, what the sale already holds (see heldKinds) — nothing for a new sale.
 */
export function lineKinds(
  wanted: ReadonlyMap<string, number>,
  variants: ReadonlyMap<string, VariantState>,
  held: Held = NOTHING_HELD,
): Map<string, LineKind> {
  const kinds = new Map<string, LineKind>();
  for (const [id, qty] of wanted) {
    const v = variants.get(id);
    if (!v) continue;
    if ((held.stock.get(id) ?? 0) > 0) kinds.set(id, "STOCK");
    else if (variantPreorderEligible(v)) kinds.set(id, "PREORDER");
    else if ((held.preorder.get(id) ?? 0) >= qty) kinds.set(id, "PREORDER");
    else if (v.stockQty <= 0) kinds.set(id, "SOLD_OUT");
    else kinds.set(id, "STOCK");
  }
  return kinds;
}
