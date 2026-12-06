export type SizeGuideRow = { size: string; values: string[] };

/** An uploaded picture of a size chart. width/height are the image's own pixel size, recorded at
 * upload so the customer page can reserve the right space and show it uncropped. */
export type SizeGuideImage = { url: string; width: number; height: number };

/** A size guide: a measurements table, pictures, or both. A guide with only pictures has no
 * columns/rows. */
export type SizeGuideData = { columns: string[]; rows: SizeGuideRow[]; images: SizeGuideImage[] };

/** A reusable, admin-saved size guide (SizeGuideTemplate), importable directly into any
 * product's own Size guide panel instead of retyping the same columns/rows. */
export type SizeGuideTemplateOption = { id: string; name: string; data: SizeGuideData };

export const DEFAULT_SIZE_GUIDE_COLUMNS = ["Chest", "Length", "Sleeve"];

/** Ceiling on how many measurement columns (Chest, Length, Sleeve, Waist, ...) a single size
 * guide table can have — shared by the UI's "+ col" gate and both server-side zod schemas
 * (admin-products.ts, admin-size-guides.ts) so the three can't drift out of sync. */
export const MAX_SIZE_GUIDE_COLUMNS = 12;

/** How many pictures one size guide can carry. */
export const MAX_SIZE_GUIDE_IMAGES = 6;

/** Narrows a stored size guide (Product.sizeGuide / SizeGuideTemplate.data JSON) into something usable,
 * or null if it has neither a table nor a picture. A table with columns but no rows doesn't count as a
 * table; a bad picture entry is dropped rather than failing the whole guide. There is deliberately no
 * stand-in chart for a product whose guide is null: nothing entered means no size guide is shown
 * (PDP link hidden, /size-guide says so) — never a made-up table. */
export function parseSizeGuide(value: unknown): SizeGuideData | null {
  if (!value || typeof value !== "object") return null;
  const v = value as { columns?: unknown; rows?: unknown; images?: unknown };

  let columns: string[] = [];
  let rows: SizeGuideRow[] = [];
  if (Array.isArray(v.columns) && Array.isArray(v.rows)) {
    const cols = v.columns.filter((c): c is string => typeof c === "string" && c.trim() !== "");
    const rs = v.rows
      .filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null)
      .map((r) => ({
        size: typeof r.size === "string" ? r.size.trim() : "",
        values: Array.isArray(r.values)
          ? r.values.map((x) => (typeof x === "string" ? x : x == null ? "" : String(x)))
          : [],
      }))
      .filter((r) => r.size !== "");
    if (cols.length > 0 && rs.length > 0) {
      columns = cols;
      rows = rs;
    }
  }

  const images: SizeGuideImage[] = Array.isArray(v.images)
    ? v.images.flatMap((img): SizeGuideImage[] => {
        if (!img || typeof img !== "object") return [];
        const { url, width, height } = img as Record<string, unknown>;
        if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return [];
        const w = typeof width === "number" && Number.isFinite(width) && width > 0 ? Math.round(width) : 1000;
        const h = typeof height === "number" && Number.isFinite(height) && height > 0 ? Math.round(height) : 1000;
        return [{ url, width: w, height: h }];
      }).slice(0, MAX_SIZE_GUIDE_IMAGES)
    : [];

  if (rows.length === 0 && images.length === 0) return null;
  return { columns, rows, images };
}
