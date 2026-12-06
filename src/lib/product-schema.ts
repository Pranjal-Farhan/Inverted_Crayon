import { z } from "zod";
import { APPAREL_SIZES_XS, ONE_SIZE, orderSizes } from "@/lib/sizes";
import { MAX_SIZE_GUIDE_COLUMNS, MAX_SIZE_GUIDE_IMAGES } from "@/lib/size-guide";

// The product form's data shape and its validation rules, in one place that is NOT a "use server"
// file (those can only export async functions). saveProduct (src/actions/admin-products.ts) checks
// every save against productSchema; the JSON importer (src/lib/product-import.ts) checks what it
// builds against the very same schema before anything is written.

export const VALID_SIZES = [...APPAREL_SIZES_XS, ONE_SIZE] as [string, ...string[]];

/** One size guide, as saved on a product or a reusable template: a measurements table, pictures of a
 * size chart, or both (never neither). Shared by saveProduct and the template actions so the two
 * can't drift apart. Picture URLs must be http(s) — they come from the upload route (ImgBB). */
export const sizeGuideSchema = z
  .object({
    columns: z.array(z.string().trim().min(1)).max(MAX_SIZE_GUIDE_COLUMNS),
    rows: z.array(z.object({ size: z.string().trim().min(1), values: z.array(z.string()) })),
    images: z
      .array(
        z.object({
          url: z.string().trim().max(1000).regex(/^https?:\/\//i, "A size guide picture needs a web address."),
          width: z.number().int().min(1).max(30000),
          height: z.number().int().min(1).max(30000),
        }),
      )
      .max(MAX_SIZE_GUIDE_IMAGES, `A size guide can have at most ${MAX_SIZE_GUIDE_IMAGES} pictures.`)
      .default([]),
  })
  .superRefine((g, ctx) => {
    if (g.rows.length > 0 && g.columns.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["columns"], message: "Add at least one measurement column." });
    }
    if (g.rows.length === 0 && g.images.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Add at least one size row or one picture to the size guide." });
    }
  });

export const variantSchema = z.object({
  id: z.string().optional(),
  // Only meaningful for a brand-new variant (no id yet) — the client generates an instant
  // title/size/color-derived preview the moment the row is created (ProductEditorForm.tsx);
  // the server re-verifies/disambiguates it (ensureUniqueSkus) rather than trusting it outright.
  // Ignored entirely for an existing variant, whose real sku is left untouched on update.
  sku: z.string().trim().min(1, "SKU is required."),
  // The admin editor only ever generates a full color block from APPAREL_SIZES or [ONE_SIZE]
  // (ProductEditorForm.tsx's addColor()/backfillColorGroups()) — this is defense in depth, not
  // the primary guard, against any payload that didn't come from that UI.
  size: z.enum(VALID_SIZES, { message: "Size must be one of XS, S, M, L, XL, XXL, XXXL, or One Size." }),
  color: z.string().trim().min(1, "Color is required."),
  colorHex: z.string().optional(),
  stockQty: z.number().int().min(0),
  lowStockThreshold: z.number().int().min(0).default(5),
  priceOverride: z.number().positive().nullable().optional(),
  preorderAdvanceAmount: z.number().min(0).nullable().optional(),
  // Sold-out sizes are open to preorder automatically; this is the per-size "don't" switch.
  noPreorder: z.boolean().default(false),
});

export const productSchema = z.object({
  id: z.string().optional(),
  title: z.string().trim().min(2, "Title must be at least 2 characters."),
  slug: z.string().trim().min(2, "Slug must be at least 2 characters."),
  // The description is three sections on the product page — all optional, to save a draft or to
  // publish. A section left empty is simply not shown on the product page (ProductDescription), so
  // a listing can go up now and be written up later. Mood is also the plain-text summary stored in
  // Product.description, which is "" when Mood is empty.
  mood: z.string().trim().max(2000, "Mood is too long (2000 characters max).").default(""),
  build: z.string().trim().max(2000, "Build is too long (2000 characters max).").default(""),
  howToWear: z.string().trim().max(2000, "How n when to wear is too long (2000 characters max).").default(""),
  categoryId: z.string().min(1, "Select a category."),
  // Unisex products only: a Men and a Women subcategory the product is also listed under (null = none).
  // saveProduct checks they really are a Men / Women category, and drops them for a non-Unisex product.
  menCategoryId: z.string().nullable().default(null),
  womenCategoryId: z.string().nullable().default(null),
  basePrice: z.number().positive(),
  // What one unit costs the business (admin-only; Finance prices cost of goods from it). Left out =
  // "don't touch the saved value", null = clear it. Ignored entirely unless the signed-in account
  // may use Finance — see saveProduct.
  purchaseCost: z.number().min(0, "Purchase cost can't be negative.").max(10_000_000, "Purchase cost is too large.").nullable().optional(),
  // A standing markdown set directly on the product — null discountType means no discount (the
  // "off" state); when set, discountValue must be present too (enforced below, since zod can't
  // express "both or neither" with plain field types).
  discountType: z.enum(["PERCENT", "AMOUNT"]).nullable().default(null),
  discountValue: z.number().positive().nullable().default(null),
  status: z.enum(["DRAFT", "ACTIVE"]),
  seoTitle: z.string().optional(),
  seoDescription: z.string().optional(),
  freeDelivery: z.enum(["NONE", "INSIDE_DHAKA", "NATIONWIDE"]).default("NONE"),
  // Per-product shipping override — null keeps the store's default rate for that zone.
  deliveryChargeInsideDhaka: z.number().min(0).nullable().default(null),
  deliveryChargeOutsideDhaka: z.number().min(0).nullable().default(null),
  tagNew: z.boolean().default(false),
  tagPreorder: z.boolean().default(false),
  tagLimited: z.boolean().default(false),
  tagBestseller: z.boolean().default(false),
  // Product-locked coupons valid on this product (see Discount.scope). Anything that isn't
  // actually a product-locked coupon is ignored when saving — global coupons need no attaching.
  couponIds: z.array(z.string()).default([]),
  variants: z.array(variantSchema).min(1),
  sizeGuide: sizeGuideSchema.nullable().default(null),
}).superRefine((data, ctx) => {
  if (data.discountType && data.discountValue == null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["discountValue"], message: "Enter a discount amount or percent." });
  }
  if (data.discountType === "PERCENT" && data.discountValue != null && data.discountValue > 100) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["discountValue"], message: "Percent off can't exceed 100." });
  }
  if (data.discountType === "AMOUNT" && data.discountValue != null && data.discountValue >= data.basePrice) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["discountValue"], message: "Amount off must be less than the base price." });
  }
  // A product comes in some of the standard sizes (or just "One Size"), and every color comes in
  // the same ones — no size twice under a color, never a mix of apparel sizes and "One Size", and
  // no color with a size the others lack. The admin editor can't actually produce anything else
  // (it adds and removes a size for every color at once), so this only ever fires against a
  // payload that didn't come from that UI.
  const byColor = new Map<string, string[]>();
  for (const v of data.variants) {
    const key = v.color.trim().toLowerCase();
    if (!byColor.has(key)) byColor.set(key, []);
    byColor.get(key)!.push(v.size);
  }
  let firstColor: string | null = null;
  let firstSet: Set<string> | null = null;
  for (const [colorKey, sizes] of byColor) {
    const sizeSet = new Set(sizes);
    if (sizeSet.size !== sizes.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Color "${colorKey}" lists a size more than once.` });
      continue;
    }
    if (sizeSet.has(ONE_SIZE) && sizes.length > 1) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Color "${colorKey}" must have exactly one "One Size" variant.` });
      continue;
    }
    if (firstSet === null) {
      firstColor = colorKey;
      firstSet = sizeSet;
    } else if (sizeSet.size !== firstSet.size || [...sizeSet].some((s) => !firstSet!.has(s))) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Every color must come in the same sizes — "${colorKey}" has ${orderSizes(sizeSet).join(", ")} but "${firstColor}" has ${orderSizes(firstSet).join(", ")}.`,
      });
    }
  }
});

export type ProductFormInput = z.infer<typeof productSchema>;

export function formatProductValidationError(issues: z.ZodIssue[]) {
  return issues
    .map((issue) => {
      const [field, index] = issue.path;
      if (field === "variants" && typeof index === "number") {
        const variantField = issue.path[2];
        const label = typeof variantField === "string" ? variantField.toUpperCase() : "VALUE";
        return `Variant ${index + 1} ${label}: ${issue.message}`;
      }
      // The description messages already name their section ("Build is too long…"), and the field
      // key (howToWear) isn't what the admin sees on screen — so no prefix.
      if (field === "mood" || field === "build" || field === "howToWear") return issue.message;
      return `${typeof field === "string" ? field : "Product"}: ${issue.message}`;
    })
    .join(" ");
}
