import "server-only";
import { getContentBlock } from "@/lib/public-cache";
import { DEFAULT_PREORDER_GUIDELINES, type PreorderGuidelinesData } from "@/lib/footer-defaults";

/**
 * The preorder guidelines for a product page, or null when there is nothing to show (the admin
 * switched the button off, or left no guideline text). Read through the same tagged cache as the
 * footer and the FAQ page, so saving in Admin → Footer shows up on every product page right away.
 * Until anything is saved, the starter text in footer-defaults.ts is used.
 */
export async function getPreorderGuidelines(): Promise<PreorderGuidelinesData | null> {
  const block = await getContentBlock("preorder_guidelines");
  const saved = (block?.data ?? {}) as Partial<PreorderGuidelinesData>;
  if ((saved.enabled ?? DEFAULT_PREORDER_GUIDELINES.enabled) === false) return null;

  const rawItems = Array.isArray(saved.items) ? saved.items : DEFAULT_PREORDER_GUIDELINES.items;
  const items = rawItems
    .filter((i) => i && typeof i.text === "string" && i.text.trim() !== "")
    .map((i) => ({ heading: typeof i.heading === "string" ? i.heading.trim() : "", text: i.text.trim() }));
  if (items.length === 0) return null;

  const title = typeof saved.title === "string" && saved.title.trim() ? saved.title.trim() : DEFAULT_PREORDER_GUIDELINES.title;
  return { enabled: true, title, items };
}
