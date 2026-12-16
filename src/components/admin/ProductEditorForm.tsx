"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { beginNavigationTo } from "@/lib/navigation-pending";
import { useId, useMemo, useRef, useState, useTransition } from "react";
import {
  saveProduct,
  deleteProduct,
  deleteProductImage,
  reorderProductImages,
  type ProductFormInput,
  type ProductImageRow,
} from "@/actions/admin-products";
import { Panel } from "@/components/admin/Panel";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { DESCRIPTION_SECTIONS, SectionHeading, type DescriptionSectionKey } from "@/components/brand/DescriptionMarks";
import { VariantStockStepper } from "@/components/admin/VariantStockStepper";
import { SizeGuideTable } from "@/components/admin/SizeGuideTable";
import { SizeGuideImages } from "@/components/admin/SizeGuideImages";
import { ManufacturerLinksPanel } from "@/components/admin/ManufacturerLinksPanel";
import { CopyImageLink } from "@/components/admin/CopyImageLink";
import type { ManufacturerLinkRow } from "@/actions/admin-manufacturer-links";
import { DEFAULT_SIZE_GUIDE_COLUMNS, type SizeGuideImage, type SizeGuideRow, type SizeGuideTemplateOption } from "@/lib/size-guide";
import { slugify } from "@/lib/slugify";
import { describeStage, uploadProductPhotos, type UploadStage } from "@/lib/client-upload";
import { APPAREL_SIZES, APPAREL_SIZES_XS, ONE_SIZE, orderSizes } from "@/lib/sizes";
import { formatTaka } from "@/lib/money";
import { COUPON_STATUS_LABEL } from "@/lib/coupon-format";
import type { CouponOption } from "@/lib/coupon-options";

type StagedImage = { file: File; previewUrl: string };
type Branch = "MEN" | "WOMEN" | "UNISEX";
type CategoryOption = { id: string; name: string; slug: string; gender: Branch };

/** Short, deterministic, random-looking token derived from a string — not Math.random(). A
 * variant row's seed needs to be assignable the instant the row is created, including the
 * product form's very first render, which happens once on the server (SSR) and then again
 * during the client's hydration pass; Math.random() would produce a different value each time,
 * so the server-rendered SKU preview text wouldn't match what the client renders and React
 * would flag a hydration mismatch. Hashing a value built from useId() (React's own
 * server/client-stable unique-id primitive) sidesteps that entirely. */
function hashToken(input: string, len: number): string {
  let h = 0;
  for (let i = 0; i < input.length; i++) h = (Math.imul(h, 31) + input.charCodeAt(i)) >>> 0;
  return h.toString(36).toUpperCase().padStart(len, "0").slice(-len);
}

/** Title/size/color-derived SKU preview for a not-yet-saved variant. Pure given `seed`, so
 * calling it again on every render as title/size/color change doesn't make the value jump
 * around — only the human-readable parts track the current form state, while `seed` (assigned
 * once, the instant the row is created — see the `nextSkuSeed` calls below) keeps the value
 * stable and unique-looking. The server re-verifies it's actually unique (and appends further
 * randomness only if it collides with some other variant) on save, but this is the real
 * candidate value, not a throwaway placeholder swapped out later. */
function previewSku(title: string, size: string, color: string, seed: string): string {
  const titlePart = slugify(title).replace(/-/g, "").slice(0, 6).toUpperCase() || "SKU";
  const sizePart = size.replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase() || "OS";
  const colorPart = color.replace(/[^a-zA-Z0-9]/g, "").slice(0, 3).toUpperCase() || "COL";
  return `${titlePart}-${sizePart}-${colorPart}-${seed}`;
}

type VariantRow = {
  id?: string;
  /** The real, persisted SKU — only meaningful once `id` is set (an existing variant). For a
   * not-yet-saved row this is ignored in favor of `skuOverride` (when the admin typed one) or a
   * live previewSku() computed from the current title/size/color, so it stays accurate even if
   * those change before the product is saved. */
  sku: string;
  /** Assigned once, the instant an unsaved row is created — see previewSku(). Unused once the
   * row has a real `id`. */
  skuSeed?: string;
  /** What the admin typed into the SKU box of an unsaved row (the box starts out showing the
   * auto-generated preview). Absent = use the preview. Ignored once the row has an `id` — a saved
   * variant's SKU never changes. Client-only: zod strips it before the server sees the row, and
   * the server still cleans and de-duplicates whatever SKU it is sent (ensureUniqueSkus). */
  skuOverride?: string;
  /** Fixed at creation (one of APPAREL_SIZES, or ONE_SIZE) — never admin-editable per row, see
   * addColor(). */
  size: string;
  /** Which color block this row belongs to — a client-only id, never sent to the server (zod
   * strips unrecognized keys), stable for the row's whole life regardless of what `color` gets
   * renamed to. Grouping/updates match on this, NOT on `color` text: two blocks are only ever
   * merged by the admin explicitly, never as a side effect of one block's name happening to
   * equal another's (which would otherwise silently fold two colors' rows into one 12-row mess
   * the moment their names collided, mid-rename). */
  groupId: string;
  color: string;
  colorHex: string;
  stockQty: number;
  lowStockThreshold: number;
  priceOverride: number | null;
  /** Legacy amount, no longer decides anything (kept as it was) — see the note in schema.prisma. */
  preorderAdvanceAmount: number | null;
  /** True = this size takes no preorders once it sells out (it just says SOLD OUT). Default: it does. */
  noPreorder: boolean;
};

/** The shape the server actually sends for an existing product's variants — no `groupId` (a
 * purely client-side concept, see VariantRow) and no `skuSeed` (only ever needed for an unsaved
 * row). backfillColorGroups() turns this into real VariantRows, assigning one groupId per
 * distinct `color` string found — at load time, two rows sharing a color string genuinely are
 * the same saved color, so grouping by the text itself is correct here specifically. */
type IncomingVariantRow = Omit<VariantRow, "groupId" | "skuSeed" | "skuOverride">;

/** A product's variants are grouped into one block per color, each block always holding exactly
 * the sizes this product comes in (`sizes` — chosen per product, or the single "One Size"). Existing
 * data can be missing a size within a color (saved before a size existed, say) — this fills those
 * in as fresh, unsaved rows (0 stock) so every color block is complete, and the gap is closed for
 * good the next time the product is saved. Pure given
 * `seedBase` (from useId(), stable across SSR/hydration — see hashToken), so it's safe to call
 * from a useState initializer during render, unlike the ref-based nextSkuSeed(). */
function backfillColorGroups(rows: IncomingVariantRow[], sizes: readonly string[], seedBase: string): VariantRow[] {
  const order: string[] = [];
  const byColor = new Map<string, IncomingVariantRow[]>();
  for (const r of rows) {
    if (!byColor.has(r.color)) {
      byColor.set(r.color, []);
      order.push(r.color);
    }
    byColor.get(r.color)!.push(r);
  }
  const result: VariantRow[] = [];
  for (const color of order) {
    const group = byColor.get(color)!;
    const colorHex = group[0]?.colorHex ?? "#0c0c0d";
    const groupId = hashToken(`${seedBase}:group:${color}`, 8);
    for (const size of sizes) {
      const found = group.find((r) => r.size === size);
      result.push(
        found
          ? { ...found, groupId }
          : {
            sku: "",
            skuSeed: hashToken(`${seedBase}:backfill:${color}:${size}`, 4),
            groupId,
            size,
            color,
            colorHex,
            stockQty: 0,
            lowStockThreshold: 5,
            priceOverride: null,
            preorderAdvanceAmount: null,
            noPreorder: false,
          },
      );
    }
  }
  return result;
}

export function ProductEditorForm({
  initial,
  categories,
  sizeGuideTemplates = [],
  couponOptions = [],
  standardDelivery,
  canSeePurchaseCost = false,
}: {
  initial:
    | (ProductFormInput & {
        variants: IncomingVariantRow[];
        images: ProductImageRow[];
        manufacturerLinks: ManufacturerLinkRow[];
      })
    | null;
  categories: CategoryOption[];
  sizeGuideTemplates?: SizeGuideTemplateOption[];
  /** Every product-locked coupon — the "Coupons" panel's checklist. */
  couponOptions?: CouponOption[];
  /** What a product with no delivery charge of its own is charged, per zone (store-settings.ts). */
  standardDelivery: { insideDhaka: number; outsideDhaka: number };
  /** Admins only (anyone who can open Finance). Staff never get the field, nor the saved figure. */
  canSeePurchaseCost?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // A stable, server/client-matching base for generating variant SKU seeds (see hashToken) —
  // useId() itself is guaranteed identical between SSR and hydration; counting up from it per
  // row keeps every seed distinct within this one form instance. The counter lives in a ref, so
  // nextSkuSeed() may only be called from event handlers (addColor, submit) — never during
  // render, where reading a ref's current value is disallowed (react-hooks/refs). The seeds
  // needed during render itself (backfillColorGroups(), below) are derived straight from
  // skuSeedBase with a fixed suffix instead, bypassing the ref entirely.
  const skuSeedBase = useId();
  const skuSeedCounter = useRef(0);
  function nextSkuSeed(): string {
    skuSeedCounter.current += 1;
    return hashToken(`${skuSeedBase}:${skuSeedCounter.current}`, 4);
  }

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [images, setImages] = useState<ProductImageRow[]>(initial?.images ?? []);
  const [staged, setStaged] = useState<StagedImage[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, startDelete] = useTransition();
  const [uploadProgress, setUploadProgress] = useState<UploadStage | null>(null);

  const [title, setTitle] = useState(initial?.title ?? "");
  const [slug, setSlug] = useState(initial?.slug ?? "");
  // Auto-derived from the title while the admin hasn't touched it directly — once they do
  // (or when editing an already-saved product, where the slug is its live URL), title edits
  // stop silently rewriting it, so renaming a product never breaks an already-shared link.
  const [slugTouched, setSlugTouched] = useState(Boolean(initial));
  function handleTitleChange(next: string) {
    setTitle(next);
    if (!slugTouched) setSlug(slugify(next));
  }
  function handleSlugChange(next: string) {
    setSlug(next);
    setSlugTouched(true);
  }
  const descId = useId();
  const [copy, setCopy] = useState<Record<DescriptionSectionKey, string>>({
    mood: initial?.mood ?? "",
    build: initial?.build ?? "",
    wear: initial?.howToWear ?? "",
  });
  const initialCategory = initial ? categories.find((c) => c.id === initial.categoryId) : undefined;
  const [branch, setBranch] = useState<Branch>(initialCategory?.gender ?? "UNISEX");
  const [categoryId, setCategoryId] = useState(
    initial?.categoryId ?? categories.find((c) => c.gender === "UNISEX")?.id ?? "",
  );
  // Unisex products only: a Men and a Women subcategory to also list the product under ("" = none).
  const [menCategoryId, setMenCategoryId] = useState(initial?.menCategoryId ?? "");
  const [womenCategoryId, setWomenCategoryId] = useState(initial?.womenCategoryId ?? "");
  const [basePrice, setBasePrice] = useState(initial?.basePrice ?? 1000);
  const [purchaseCost, setPurchaseCost] = useState<number | "">(initial?.purchaseCost ?? "");
  const [discountType, setDiscountType] = useState<"PERCENT" | "AMOUNT" | null>(initial?.discountType ?? null);
  const [discountValue, setDiscountValue] = useState<number | "">(initial?.discountValue ?? "");
  const [status, setStatus] = useState<"DRAFT" | "ACTIVE">(initial?.status ?? "DRAFT");
  const [freeDelivery, setFreeDelivery] = useState<"NONE" | "INSIDE_DHAKA" | "NATIONWIDE">(initial?.freeDelivery ?? "NONE");
  const [deliveryChargeInsideDhaka, setDeliveryChargeInsideDhaka] = useState<number | "">(
    initial?.deliveryChargeInsideDhaka ?? "",
  );
  const [deliveryChargeOutsideDhaka, setDeliveryChargeOutsideDhaka] = useState<number | "">(
    initial?.deliveryChargeOutsideDhaka ?? "",
  );
  const [tagNew, setTagNew] = useState(initial?.tagNew ?? false);
  const [tagPreorder, setTagPreorder] = useState(initial?.tagPreorder ?? false);
  const [tagLimited, setTagLimited] = useState(initial?.tagLimited ?? false);
  const [tagBestseller, setTagBestseller] = useState(initial?.tagBestseller ?? false);
  const [couponIds, setCouponIds] = useState<string[]>(initial?.couponIds ?? []);
  // The sizes this product comes in, in the standard order — the same for every color. A saved
  // product's are whatever its variants carry; a new product starts with S–XXXL and the admin
  // switches sizes on and off (XS is off to begin with). "One Size" is the other choice: it is the
  // product's only size (bags, hats, beanies…), so choosing it — or going back to the regular sizes —
  // replaces every size row.
  const [sizeSet, setSizeSet] = useState<string[]>(() =>
    initial?.variants.length ? orderSizes(initial.variants.map((v) => v.size)) : [...APPAREL_SIZES],
  );
  const [variants, setVariants] = useState<VariantRow[]>(() =>
    initial?.variants.length ? backfillColorGroups(initial.variants, sizeSet, skuSeedBase) : [],
  );
  const [removingSize, setRemovingSize] = useState<string | null>(null);
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const oneSize = sizeSet.length === 1 && sizeSet[0] === ONE_SIZE;
  const colorCounter = useRef(0);

  /** A row's stable identity for React keys and updates — `id` once saved, else the `skuSeed`
   * assigned at creation (both are fixed for the row's whole lifetime, unlike its position in
   * `variants`, which shifts whenever colorGroups re-sorts for display). */
  function variantKey(v: VariantRow): string {
    return v.id ?? v.skuSeed ?? "";
  }

  function updateVariant(key: string, patch: Partial<VariantRow>) {
    setVariants((rows) => rows.map((r) => (variantKey(r) === key ? { ...r, ...patch } : r)));
  }

  /** Adds one full color block at once: every size this product comes in, each its own row. Sizes are
   * switched on and off for the whole product (toggleSize), never row by row. */
  function addColor() {
    colorCounter.current += 1;
    const placeholderColor = `Color ${colorCounter.current}`;
    const groupId = `new:${colorCounter.current}:${skuSeedBase}`;
    setVariants((rows) => [
      ...rows,
      ...sizeSet.map((size) => ({
        sku: "",
        skuSeed: nextSkuSeed(),
        groupId,
        size,
        color: placeholderColor,
        colorHex: "#0c0c0d",
        stockQty: 0,
        lowStockThreshold: 5,
        priceOverride: null,
        preorderAdvanceAmount: null,
        noPreorder: false,
      })),
    ]);
  }

  /** Renames every row sharing `groupId` at once, keeping the block one unit — a size-by-size
   * rename would risk leaving some rows under the old name and some under the new. Keyed by
   * `groupId`, not the `color` text itself, so renaming one block to another's current name
   * doesn't silently fold the two together (see VariantRow.groupId). */
  function updateColorName(groupId: string, newColor: string) {
    setVariants((rows) => rows.map((r) => (r.groupId === groupId ? { ...r, color: newColor } : r)));
  }
  function updateColorHex(groupId: string, hex: string) {
    setVariants((rows) => rows.map((r) => (r.groupId === groupId ? { ...r, colorHex: hex } : r)));
  }
  /** An empty (0 stock) row for `size`, copying the color's name, swatch and price from `from`. */
  function newRowFor(from: VariantRow, size: string): VariantRow {
    return {
      sku: "",
      skuSeed: nextSkuSeed(),
      groupId: from.groupId,
      size,
      color: from.color,
      colorHex: from.colorHex,
      stockQty: 0,
      lowStockThreshold: 5,
      priceOverride: from.priceOverride,
      preorderAdvanceAmount: null,
      noPreorder: false,
    };
  }
  /** One row per color (the first of each color block) — what a new size is copied from. */
  function colorStarts(): VariantRow[] {
    const firstOfGroup = new Map<string, VariantRow>();
    for (const r of variants) if (!firstOfGroup.has(r.groupId)) firstOfGroup.set(r.groupId, r);
    return [...firstOfGroup.values()];
  }
  /** Puts a size on the product: an empty (0 stock) row for it in every color. Nothing is saved
   * until Save product. */
  function addSize(size: string) {
    const added = colorStarts().map((f) => newRowFor(f, size));
    setVariants((rows) => [...rows, ...added]);
    setSizeSet((sizes) => orderSizes([...sizes, size]));
  }
  /** Takes a size off the product: its row in every color goes when Save product is pressed. */
  function removeSize(size: string) {
    setVariants((rows) => rows.filter((r) => r.size !== size));
    setSizeSet((sizes) => sizes.filter((x) => x !== size));
    setRemovingSize(null);
  }
  /** Between "One Size" and the regular sizes: every size row is replaced — One Size gets a single
   * row per color; going back gets S–XXXL (plus the size that was clicked, if it's XS). */
  function switchTo(target: string) {
    const targetSizes = target === ONE_SIZE ? [ONE_SIZE] : orderSizes([...APPAREL_SIZES, target]);
    setVariants(colorStarts().flatMap((f) => targetSizes.map((size) => newRowFor(f, size))));
    setSizeSet(targetSizes);
    setSwitchingTo(null);
  }
  function toggleSize(size: string) {
    if (size === ONE_SIZE || oneSize) {
      if (size === ONE_SIZE && oneSize) return; // already the product's size
      // Crossing between One Size and the regular sizes replaces every row — ask first if any was
      // saved or has stock typed in.
      if (variants.some((r) => r.id || r.stockQty > 0)) setSwitchingTo(size);
      else switchTo(size);
      return;
    }
    if (!sizeSet.includes(size)) return addSize(size);
    if (sizeSet.length <= 1) return; // a product always comes in at least one size
    // A size that was saved, or has stock typed in, is removed only after the admin confirms.
    if (variants.some((r) => r.size === size && (r.id || r.stockQty > 0))) setRemovingSize(size);
    else removeSize(size);
  }
  function removeColor(groupId: string) {
    setVariants((rows) => rows.filter((r) => r.groupId !== groupId));
  }

  /** Variants grouped into one block per groupId, in first-seen order, each block's rows sorted
   * into the fixed canonical size order regardless of the underlying array's own order (a
   * backfilled row is appended at the end of its group, not inserted in place). */
  const colorGroups = useMemo(() => {
    const sizeOrder: readonly string[] = [...APPAREL_SIZES_XS, ONE_SIZE];
    const order: string[] = [];
    const byGroup = new Map<string, VariantRow[]>();
    for (const v of variants) {
      if (!byGroup.has(v.groupId)) {
        byGroup.set(v.groupId, []);
        order.push(v.groupId);
      }
      byGroup.get(v.groupId)!.push(v);
    }
    return order.map((groupId) => {
      const rows = [...byGroup.get(groupId)!].sort((a, b) => sizeOrder.indexOf(a.size) - sizeOrder.indexOf(b.size));
      return { groupId, color: rows[0]?.color ?? "", rows };
    });
  }, [variants]);

  const [sgColumns, setSgColumns] = useState<string[]>(initial?.sizeGuide?.columns.length ? initial.sizeGuide.columns : DEFAULT_SIZE_GUIDE_COLUMNS);
  const [sgImages, setSgImages] = useState<SizeGuideImage[]>(initial?.sizeGuide?.images ?? []);
  const [sgRows, setSgRows] = useState<SizeGuideRow[]>(initial?.sizeGuide?.rows ?? []);

  function updateColumnLabel(i: number, label: string) {
    setSgColumns((cols) => cols.map((c, idx) => (idx === i ? label : c)));
  }
  function addColumn() {
    setSgColumns((cols) => [...cols, "Column"]);
    setSgRows((rows) => rows.map((r) => ({ ...r, values: [...r.values, ""] })));
  }
  function removeColumn(i: number) {
    setSgColumns((cols) => cols.filter((_, idx) => idx !== i));
    setSgRows((rows) => rows.map((r) => ({ ...r, values: r.values.filter((_, idx) => idx !== i) })));
  }
  function updateRowSize(i: number, size: string) {
    setSgRows((rows) => rows.map((r, idx) => (idx === i ? { ...r, size } : r)));
  }
  function updateRowValue(i: number, colIndex: number, value: string) {
    setSgRows((rows) =>
      rows.map((r, idx) => (idx === i ? { ...r, values: r.values.map((v, vi) => (vi === colIndex ? value : v)) } : r)),
    );
  }
  function addSizeRow() {
    setSgRows((rows) => [...rows, { size: "", values: sgColumns.map(() => "") }]);
  }
  function removeSizeRow(i: number) {
    setSgRows((rows) => rows.filter((_, idx) => idx !== i));
  }
  function prefillSizesFromVariants() {
    const distinctSizes = [...new Set(variants.map((v) => v.size.trim()).filter(Boolean))];
    setSgRows((rows) => distinctSizes.map((size) => rows.find((r) => r.size === size) ?? { size, values: sgColumns.map(() => "") }));
  }

  const [importTemplateId, setImportTemplateId] = useState("");
  function importSizeGuideTemplate() {
    const template = sizeGuideTemplates.find((t) => t.id === importTemplateId);
    if (!template) return;
    setSgColumns([...template.data.columns]);
    setSgRows(template.data.rows.map((r) => ({ size: r.size, values: [...r.values] })));
    setSgImages(template.data.images.map((img) => ({ ...img })));
  }

  const subcategories = categories.filter((c) => c.gender === branch);
  const menSubcategories = categories.filter((c) => c.gender === "MEN");
  const womenSubcategories = categories.filter((c) => c.gender === "WOMEN");
  const unisexSubName = categories.find((c) => c.id === categoryId)?.name;

  function handleBranchChange(next: Branch) {
    setBranch(next);
    const stillValid = categories.find((c) => c.id === categoryId)?.gender === next;
    if (!stillValid) setCategoryId(categories.find((c) => c.gender === next)?.id ?? "");
  }

  async function handleFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) return;
    if (uploading) {
      setUploadError("An upload is still running — wait for it to finish, then add more.");
      return;
    }
    setUploadError(null);

    if (initial?.id) {
      setUploading(true);
      setUploadProgress({ index: 0, total: files.length, phase: "preparing" });
      try {
        // Each image is added to the grid the moment it lands, and a failure in one is named
        // (not silently dropped) while the rest carry on — so the admin only retries what failed.
        const { failed } = await uploadProductPhotos(initial.id, files, {
          onStage: setUploadProgress,
          onImage: (image) => setImages((prev) => [...prev, image]),
        });
        setUploadError(failed.length > 0 ? failed.map((f) => `"${f.name}": ${f.error}`).join(" ") : null);
      } finally {
        // Whatever happened above, the box must never be left saying "Uploading…".
        setUploading(false);
        setUploadProgress(null);
      }
    } else {
      setStaged((prev) => [...prev, ...files.map((file) => ({ file, previewUrl: URL.createObjectURL(file) }))]);
    }
  }

  async function removeImage(id: string) {
    setImages((prev) => prev.filter((img) => img.id !== id));
    await deleteProductImage(id);
  }

  function removeStaged(index: number) {
    setStaged((prev) => {
      const copy = [...prev];
      const [removed] = copy.splice(index, 1);
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      return copy;
    });
  }

  // The first image (index 0) is the product's cover photo everywhere it's shown as a single
  // image (ProductCard.tsx, etc.) — reordering is how an admin controls that, not just cosmetic.
  // `staged` (not-yet-uploaded files, only non-empty before the product's first save) only needs
  // a client-side swap: array order becomes upload order becomes `position`, in submit() below.
  // `images` (already-saved rows, real `position` in the DB) also persists the new order
  // immediately so it isn't lost if the admin navigates away without hitting Save.
  function moveStaged(index: number, direction: -1 | 1) {
    setStaged((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return copy;
    });
  }

  function moveImage(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= images.length) return;
    const reordered = [...images];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    setImages(reordered);
    if (initial?.id) {
      const productId = initial.id;
      startTransition(async () => {
        const res = await reorderProductImages(productId, reordered.map((img) => img.id));
        if (!res.ok) setUploadError(res.error);
      });
    }
  }

  function submit() {
    setError(null);

    if (variants.length === 0) {
      setError("Add at least one color before saving.");
      return;
    }

    // Two color blocks can't share a name (Variant's own DB constraint on (productId, size,
    // color) would reject it anyway, size-by-size) — "+ Add color" defaults every new block to
    // a distinct placeholder ("Color 1", "Color 2", …), so this only fires if the admin renamed
    // one to match another. Catching it here means a specific, actionable message instead of a
    // round trip ending in a generic "something went wrong".
    const seenColors = new Set<string>();
    for (const { color } of colorGroups) {
      const key = color.trim().toLowerCase();
      if (seenColors.has(key)) {
        setError(`Two colors are both named "${color}" — each color can only appear once. Rename one of them.`);
        return;
      }
      seenColors.add(key);
    }

    startTransition(async () => {
      // A server action that throws instead of returning {ok:false} used to escape this
      // transition entirely — the button's "Saving…" state would still clear (the transition
      // settles on rejection too), but nothing here ever ran to explain why, so it just looked
      // like the Save button silently did nothing. Every real failure path in saveProduct now
      // returns {ok:false, error} instead of throwing, but this stays as the last line of
      // defense for anything truly unexpected (a network drop mid-request, etc.) so the admin
      // always gets a message instead of a mysterious no-op.
      try {
        // Freeze each unsaved row's SKU into a real value at the moment of submission — matches
        // exactly what was last on screen: the SKU the admin typed into the box, or else the
        // live preview computed from the same title/size/color they were looking at.
        const variantsPayload = variants.map((v) =>
          v.id
            ? v
            : { ...v, sku: v.skuOverride?.trim() || previewSku(title, v.size, v.color, v.skuSeed ?? nextSkuSeed()) },
        );
        const res = await saveProduct({
          id: initial?.id,
          title,
          slug,
          mood: copy.mood,
          build: copy.build,
          howToWear: copy.wear,
          categoryId,
          // Only a Unisex product is listed under a chosen Men / Women subcategory.
          menCategoryId: branch === "UNISEX" && menCategoryId ? menCategoryId : null,
          womenCategoryId: branch === "UNISEX" && womenCategoryId ? womenCategoryId : null,
          basePrice,
          // Only sent by accounts that can see the field; leaving it out tells the server "keep what's saved".
          ...(canSeePurchaseCost ? { purchaseCost: purchaseCost === "" ? null : purchaseCost } : {}),
          discountType,
          discountValue: discountType && discountValue !== "" ? discountValue : null,
          status,
          freeDelivery,
          deliveryChargeInsideDhaka: deliveryChargeInsideDhaka === "" ? null : deliveryChargeInsideDhaka,
          deliveryChargeOutsideDhaka: deliveryChargeOutsideDhaka === "" ? null : deliveryChargeOutsideDhaka,
          tagNew,
          tagPreorder,
          tagLimited,
          tagBestseller,
          couponIds,
          variants: variantsPayload,
          sizeGuide: sgRows.length > 0 || sgImages.length > 0 ? { columns: sgColumns, rows: sgRows, images: sgImages } : null,
        });
        if (!res.ok) {
          setError(res.error);
          return;
        }
        if (staged.length > 0) {
          // The product itself did save, so whatever happens to the photos we still route to it
          // below — a retry then edits the real product instead of creating a duplicate.
          setUploadProgress({ index: 0, total: staged.length, phase: "preparing" });
          try {
            const { failed } = await uploadProductPhotos(
              res.id,
              staged.map((s) => s.file),
              { onStage: setUploadProgress },
            );
            if (failed.length > 0) {
              // Some staged images made it, some didn't — the ones that failed would otherwise
              // vanish silently (the product still saves and redirects below), so name them.
              setError(
                `Product saved. ${failed.length} of ${staged.length} images didn't upload — retry from this page: ` +
                  failed.map((f) => `"${f.name}": ${f.error}`).join(" "),
              );
            }
          } finally {
            setUploadProgress(null);
          }
        }
        beginNavigationTo(`/admin/products/${res.id}`);
        router.push(`/admin/products/${res.id}`);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong saving this product. Please try again.");
      }
    });
  }

  return (
    // minmax(0, …) columns, not plain 1fr: a grid column's minimum is otherwise "as wide as its widest
    // unbreakable content", so one very long link in the Manufacturer panel stretched the whole column
    // (and the page, sideways) instead of being cut short with "…".
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4.5 desktop:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <Panel title="Basics">
          <Field label="Title">
            <input value={title} onChange={(e) => handleTitleChange(e.target.value)} className={inputClass} />
          </Field>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              handleFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer border border-dashed p-4 text-center text-[13px] transition ${dragActive ? "border-lime text-lime" : "border-line-2 text-muted-2"
              }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) handleFiles(e.target.files);
                e.target.value = "";
              }}
            />
            {uploading
              ? uploadProgress
                ? describeStage(uploadProgress)
                : "Uploading…"
              : `Drag images here or click to browse · up to 20 per product · placeholder frames render automatically until photos are uploaded.`}
            {uploadError && <div className="mt-1 text-error">{uploadError}</div>}
          </div>
          {(images.length > 0 || staged.length > 0) && (
            <div className="mt-3 grid grid-cols-4 gap-2">
              {images.map((img, i) => (
                <div key={img.id} className="flex flex-col gap-1.5">
                  <div className="group relative aspect-square overflow-hidden border border-line">
                    <Image src={img.url} alt={img.alt ?? ""} fill sizes="25vw" quality={90} className="object-cover" />
                    {i === 0 && (
                      <span className="absolute left-1 top-1 bg-lime px-1.5 py-0.5 font-label text-[9px] tracking-[1px] text-ink">
                        COVER
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => removeImage(img.id)}
                      aria-label="Remove image"
                      className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-ink/80 text-xs text-paper"
                    >
                      ✕
                    </button>
                    <div className="absolute inset-x-1 bottom-1 flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => moveImage(i, -1)}
                        disabled={i === 0}
                        aria-label="Move earlier"
                        className="grid h-5 w-5 place-items-center rounded-full bg-ink/80 text-xs text-paper disabled:opacity-30"
                      >
                        ‹
                      </button>
                      <button
                        type="button"
                        onClick={() => moveImage(i, 1)}
                        disabled={i === images.length - 1}
                        aria-label="Move later"
                        className="grid h-5 w-5 place-items-center rounded-full bg-ink/80 text-xs text-paper disabled:opacity-30"
                      >
                        ›
                      </button>
                    </div>
                  </div>
                  {/* Under its own tile: copies THIS photo's link (its ImgBB address), not the product page's. */}
                  <CopyImageLink url={img.url} position={i + 1} total={images.length} />
                </div>
              ))}
              {staged.map((s, i) => (
                <div key={s.previewUrl} className="group relative aspect-square overflow-hidden border border-dashed border-yellow">
                  <Image src={s.previewUrl} alt="" fill unoptimized sizes="25vw" className="object-cover" />
                  {images.length === 0 && i === 0 && (
                    <span className="absolute left-1 top-1 bg-lime px-1.5 py-0.5 font-label text-[9px] tracking-[1px] text-ink">
                      COVER
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => removeStaged(i)}
                    aria-label="Remove image"
                    className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-ink/80 text-xs text-paper"
                  >
                    ✕
                  </button>
                  <div className="absolute inset-x-1 bottom-1 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => moveStaged(i, -1)}
                      disabled={i === 0}
                      aria-label="Move earlier"
                      className="grid h-5 w-5 place-items-center rounded-full bg-ink/80 text-xs text-paper disabled:opacity-30"
                    >
                      ‹
                    </button>
                    <button
                      type="button"
                      onClick={() => moveStaged(i, 1)}
                      disabled={i === staged.length - 1}
                      aria-label="Move later"
                      className="grid h-5 w-5 place-items-center rounded-full bg-ink/80 text-xs text-paper disabled:opacity-30"
                    >
                      ›
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Description — optional" className="mt-4.5">
          <p className="mb-3 text-[12px] text-muted-2">
            All three are optional — you can save and publish the listing now and write these later. The product
            page shows the ones you fill in, side by side on desktop and stacked on mobile; a blank one is left out.
          </p>
          <div className="space-y-4">
            {DESCRIPTION_SECTIONS.map((s) => {
              const boxId = `${descId}-${s.key}`;
              return (
                <div key={s.key} data-section-box={s.key} className="border border-line-2 border-l-[3px] bg-ink/40 p-3" style={{ borderLeftColor: s.color }}>
                  <div id={`${boxId}-label`}>
                    <SectionHeading spec={s} idPrefix={`ed-${s.key}`} level="div" size="sm" />
                  </div>
                  <textarea
                    id={boxId}
                    aria-labelledby={`${boxId}-label`}
                    value={copy[s.key]}
                    onChange={(e) => setCopy((prev) => ({ ...prev, [s.key]: e.target.value }))}
                    rows={s.key === "mood" ? 3 : 5}
                    maxLength={2000}
                    placeholder={s.placeholder}
                    className={`${inputClass} mt-2.5`}
                  />
                  <p className="mt-1 text-[12px] text-muted-2">{s.hint}</p>
                </div>
              );
            })}
          </div>
        </Panel>

        <Panel title="Variants — colors" className="mt-4.5">
          <p className="mb-2 text-[12px] text-muted-2">
            Every color comes in the same sizes — {oneSize ? "the single \"One Size\"" : "pick which ones below"}.
            Stock for an existing variant updates live with the +/−
            stepper (or edit the number directly) — it saves immediately, independent of the Save product button
            below. A size that sells out is <strong className="text-paper">open to preorder automatically</strong> — the
            shop shows it as SOLD OUT · PREORDER and our sales agent follows up. Tick{" "}
            <strong className="text-paper">No preorder</strong> for a size that won&apos;t come back and it will just say
            SOLD OUT (customers can ask to be notified instead).
          </p>

          <div className="mb-3">
            <p className="mb-1.5 font-label text-[13px] tracking-[1px] text-muted">SIZES THIS PRODUCT COMES IN</p>
            <div className="flex flex-wrap items-center gap-1.5">
              {APPAREL_SIZES_XS.map((size) => {
                const on = sizeSet.includes(size);
                const onlyOne = on && sizeSet.length <= 1;
                return (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={on}
                    disabled={onlyOne}
                    onClick={() => toggleSize(size)}
                    title={
                      onlyOne
                        ? "A product comes in at least one size"
                        : oneSize
                          ? `Switch from One Size to ${size} and the other regular sizes`
                          : on
                            ? `Remove ${size} from every color`
                            : `Add ${size} to every color`
                    }
                    className={`h-9 min-w-12 border-2 px-2 font-label text-[15px] ${
                      on ? "border-lime bg-lime/15 text-paper" : "border-dashed border-line-2 text-muted-2 hover:border-lime hover:text-paper"
                    } ${onlyOne ? "cursor-not-allowed" : ""}`}
                  >
                    {size}
                  </button>
                );
              })}
              <span className="px-1 text-[12px] text-muted-2">or</span>
              <button
                type="button"
                aria-pressed={oneSize}
                disabled={oneSize}
                onClick={() => toggleSize(ONE_SIZE)}
                title={oneSize ? "A product comes in at least one size" : "One Size — for bags, hats, beanies and the like. Replaces the regular sizes."}
                className={`h-9 min-w-24 border-2 px-3 font-label text-[15px] ${
                  oneSize ? "border-lime bg-lime/15 text-paper cursor-not-allowed" : "border-dashed border-line-2 text-muted-2 hover:border-lime hover:text-paper"
                }`}
              >
                One Size
              </button>
            </div>
            <p className="mt-1.5 text-[12px] text-muted-2">
              Click a size to add it to, or take it off, every color. The shop only shows the sizes that are on.{" "}
              <strong className="text-paper">One Size</strong> (bags, hats, beanies…) is a product&apos;s only size, so
              choosing it — or going back to the regular sizes — replaces all the size rows. Nothing is saved or deleted
              until you press Save product; past orders keep their record.
            </p>
          </div>

          <ConfirmDialog
            open={removingSize !== null}
            title={`Remove size ${removingSize ?? ""}?`}
            confirmLabel="Yes, remove it"
            cancelLabel="No, keep it"
            onCancel={() => setRemovingSize(null)}
            onConfirm={() => removingSize && removeSize(removingSize)}
          >
            <p>
              This takes <strong className="text-paper">{removingSize}</strong> off every color — the shop stops showing it.
              {(() => {
                const rows = variants.filter((r) => r.size === removingSize);
                const stock = rows.reduce((n, r) => n + r.stockQty, 0);
                return stock > 0 ? ` The ${stock} in stock across ${rows.length} ${rows.length === 1 ? "row" : "rows"} goes with it.` : "";
              })()}
            </p>
            <p>It only happens when you press Save product. Past orders keep their line items.</p>
          </ConfirmDialog>

          <ConfirmDialog
            open={switchingTo !== null}
            title={switchingTo === ONE_SIZE ? "Switch to One Size?" : "Switch to the regular sizes?"}
            confirmLabel="Yes, switch"
            cancelLabel="No, keep it"
            onCancel={() => setSwitchingTo(null)}
            onConfirm={() => switchingTo && switchTo(switchingTo)}
          >
            <p>
              This replaces every size row ({variants.length} {variants.length === 1 ? "row" : "rows"}, {variants.reduce((n, r) => n + r.stockQty, 0)} in stock)
              with {switchingTo === ONE_SIZE ? "a single One Size row" : "S, M, L, XL, XXL and XXXL rows"} for each color, all at 0 stock.
            </p>
            <p>It only happens when you press Save product. Past orders keep their line items.</p>
          </ConfirmDialog>

          {colorGroups.map(({ groupId, color, rows }) => (
            <div key={groupId} className="mb-4 border border-line-2 p-3">
              <div className="mb-2 flex items-center gap-2">
                <input
                  value={color}
                  onChange={(e) => updateColorName(groupId, e.target.value)}
                  placeholder="Color name"
                  className={`${cellClass} max-w-[180px]`}
                />
                <input
                  type="color"
                  value={rows[0]?.colorHex ?? "#0c0c0d"}
                  onChange={(e) => updateColorHex(groupId, e.target.value)}
                  title="Pick the swatch color"
                  className="h-[30px] w-10 cursor-pointer border border-line-2 bg-ink p-0.5"
                />
                <input
                  value={rows[0]?.colorHex ?? "#0c0c0d"}
                  onChange={(e) => updateColorHex(groupId, e.target.value)}
                  placeholder="#rrggbb"
                  className={`${cellClass} w-24`}
                />
                <button
                  type="button"
                  onClick={() => removeColor(groupId)}
                  className="ml-auto text-[12px] text-muted hover:text-error"
                >
                  Remove color
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="text-left text-muted">
                      {["SKU", "Size", "Stock", "Low@", "Price ৳", "No preorder"].map((h) => (
                        <th key={h} className="font-label pb-1.5">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((v) => {
                      const key = variantKey(v);
                      return (
                        <tr key={key}>
                          <td
                            className={`min-w-[11rem] pr-1.5 py-1 ${v.id ? "text-muted" : ""}`}
                            title={
                              v.id
                                ? "A saved SKU can't be changed."
                                : "Auto-generated — type your own to replace it. Letters, numbers and dashes only; if it's already taken, a short code is added."
                            }
                          >
                            {v.id ? (
                              v.sku
                            ) : (
                              <input
                                value={v.skuOverride ?? previewSku(title, v.size, v.color, v.skuSeed ?? "")}
                                onChange={(e) => updateVariant(key, { skuOverride: e.target.value })}
                                // Cleared and left empty = go back to the auto-generated one.
                                onBlur={(e) => {
                                  if (!e.target.value.trim()) updateVariant(key, { skuOverride: undefined });
                                }}
                                aria-label={`SKU for ${v.color} ${v.size}`}
                                className={`${cellClass} w-44 font-mono uppercase`}
                              />
                            )}
                          </td>
                          <td className="pr-1.5 py-1 font-label">{v.size}</td>
                          <td className="pr-1.5 py-1">
                            {v.id ? (
                              <VariantStockStepper variantId={v.id} initialStock={v.stockQty} />
                            ) : (
                              <input
                                type="number"
                                value={v.stockQty}
                                onChange={(e) => updateVariant(key, { stockQty: Number(e.target.value) })}
                                title="Starting stock count — saved when this new variant is saved with the product."
                                className={`${cellClass} w-16`}
                              />
                            )}
                          </td>
                          <td className="pr-1.5 py-1">
                            <input
                              type="number"
                              value={v.lowStockThreshold}
                              onChange={(e) => updateVariant(key, { lowStockThreshold: Number(e.target.value) })}
                              className={`${cellClass} w-14`}
                            />
                          </td>
                          <td className="pr-1.5 py-1">
                            <input
                              type="number"
                              value={v.priceOverride ?? ""}
                              placeholder={String(basePrice)}
                              onChange={(e) => updateVariant(key, { priceOverride: e.target.value ? Number(e.target.value) : null })}
                              className={`${cellClass} w-20`}
                            />
                          </td>
                          <td className="pr-1.5 py-1">
                            <input
                              type="checkbox"
                              checked={v.noPreorder}
                              aria-label={`No preorder for ${v.size} ${v.color}`}
                              title="Tick to stop this size taking preorders once it sells out — it will just say SOLD OUT (with Notify me)."
                              onChange={(e) => updateVariant(key, { noPreorder: e.target.checked })}
                              className="h-4 w-4 accent-[var(--color-ic-error)]"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          <button onClick={addColor} className="mt-1 border border-line-2 px-3 py-1.5 text-[13px] hover:border-lime">
            + Add color
          </button>
        </Panel>

        <Panel title="Size guide" className="mt-4.5">
          <p className="mb-2 text-[12px] text-muted-2">
            Measurements and/or pictures shown on this product&apos;s PDP under &quot;Size guide →&quot;. Leave every
            row empty and add no pictures and this product simply has no size guide — the link is hidden and no default
            chart is shown.
          </p>
          <div className="mb-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={prefillSizesFromVariants}
              className="border border-line-2 px-2.5 py-1.5 text-[12px] hover:border-lime"
            >
              Use sizes from variants
            </button>
            {sizeGuideTemplates.length > 0 && (
              <>
                <span className="text-[12px] text-muted-2">or import a saved template:</span>
                <select
                  value={importTemplateId}
                  onChange={(e) => setImportTemplateId(e.target.value)}
                  className="border border-line-2 bg-ink px-2 py-1.5 text-[12px] outline-none focus:border-lime"
                >
                  <option value="">Choose template…</option>
                  {sizeGuideTemplates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={importSizeGuideTemplate}
                  disabled={!importTemplateId}
                  className="border border-line-2 px-2.5 py-1.5 text-[12px] hover:border-lime disabled:opacity-40"
                >
                  Import (replaces the current table and pictures)
                </button>
              </>
            )}
          </div>
          <SizeGuideTable
            columns={sgColumns}
            rows={sgRows}
            onColumnLabelChange={updateColumnLabel}
            onAddColumn={addColumn}
            onRemoveColumn={removeColumn}
            onRowSizeChange={updateRowSize}
            onRowValueChange={updateRowValue}
            onAddRow={addSizeRow}
            onRemoveRow={removeSizeRow}
          />
          <div className="mt-4">
            <SizeGuideImages images={sgImages} onChange={setSgImages} />
          </div>
        </Panel>
      </div>

      <div className="min-w-0">
        <Panel title="Organize">
          <Field label="Main category">
            <select value={branch} onChange={(e) => handleBranchChange(e.target.value as Branch)} className={inputClass}>
              <option value="UNISEX">Unisex</option>
              <option value="MEN">Men</option>
              <option value="WOMEN">Women</option>
            </select>
          </Field>
          <Field label="Sub category">
            {subcategories.length > 0 ? (
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputClass}>
                {subcategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : (
              <p className="text-[13px] text-muted-2">
                No subcategories under this branch yet — add one from{" "}
                <a href="/admin/categories" className="text-cyan hover:underline">
                  Categories
                </a>
                .
              </p>
            )}
          </Field>
          {branch === "UNISEX" && (
            <div className="mb-3 border-l-2 border-lime/60 pl-3.5">
              <p className="mb-2.5 text-[13px] leading-snug text-muted-2">
                A Unisex product is listed under both <strong className="font-medium text-muted">Men</strong> and{" "}
                <strong className="font-medium text-muted">Women</strong>
                {unisexSubName ? (
                  <>
                    {" "}— automatically under the Men and Women category named <strong className="font-medium text-muted">{unisexSubName}</strong>
                  </>
                ) : null}
                . Pick a Men and a Women sub category below to list it there too.
              </p>
              <Field label="Also list under Men → sub category">
                <select value={menCategoryId} onChange={(e) => setMenCategoryId(e.target.value)} className={inputClass}>
                  <option value="">— none —</option>
                  {menSubcategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {menSubcategories.length === 0 && <NoSubcategoriesHint branch="Men" />}
              </Field>
              <Field label="Also list under Women → sub category" className="!mb-0">
                <select value={womenCategoryId} onChange={(e) => setWomenCategoryId(e.target.value)} className={inputClass}>
                  <option value="">— none —</option>
                  {womenSubcategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {womenSubcategories.length === 0 && <NoSubcategoriesHint branch="Women" />}
              </Field>
            </div>
          )}
          <Field label="Base price ৳">
            <input type="number" value={basePrice} onChange={(e) => setBasePrice(Number(e.target.value))} className={inputClass} />
          </Field>
          <Field label="Discount">
            <div className="flex gap-2">
              <select
                value={discountType ?? ""}
                onChange={(e) => {
                  const next = e.target.value === "" ? null : (e.target.value as "PERCENT" | "AMOUNT");
                  setDiscountType(next);
                  if (!next) setDiscountValue("");
                }}
                className={`${inputClass} max-w-[150px]`}
              >
                <option value="">No discount</option>
                <option value="PERCENT">Percent off</option>
                <option value="AMOUNT">Amount off ৳</option>
              </select>
              {discountType && (
                <input
                  type="number"
                  min={0}
                  max={discountType === "PERCENT" ? 100 : undefined}
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value === "" ? "" : Number(e.target.value))}
                  placeholder={discountType === "PERCENT" ? "e.g. 20" : "e.g. 300"}
                  className={inputClass}
                />
              )}
            </div>
            {discountType && discountValue !== "" && discountValue > 0 && (
              <p className="mt-1.5 text-[13px] text-muted">
                {formatTaka(basePrice)} →{" "}
                <span className="text-lime">
                  {formatTaka(
                    Math.max(
                      discountType === "PERCENT" ? basePrice * (1 - discountValue / 100) : basePrice - discountValue,
                      0,
                    ),
                  )}
                </span>{" "}
                everywhere this product shows, until removed.
              </p>
            )}
          </Field>
          <Field label="Free delivery">
            <select value={freeDelivery} onChange={(e) => setFreeDelivery(e.target.value as typeof freeDelivery)} className={inputClass}>
              <option value="NONE">None</option>
              <option value="INSIDE_DHAKA">Free delivery — Inside Dhaka</option>
              <option value="NATIONWIDE">Free delivery — Nationwide</option>
            </select>
          </Field>
          <Field label="Delivery fee ৳ — set it here per product; leave a box blank to use the standard fee (Settings → Delivery)">
            <div className="flex gap-2">
              <input
                type="number"
                min={0}
                value={deliveryChargeInsideDhaka}
                onChange={(e) => setDeliveryChargeInsideDhaka(e.target.value === "" ? "" : Number(e.target.value))}
                placeholder={`Inside Dhaka — standard ৳${standardDelivery.insideDhaka}`}
                className={inputClass}
              />
              <input
                type="number"
                min={0}
                value={deliveryChargeOutsideDhaka}
                onChange={(e) => setDeliveryChargeOutsideDhaka(e.target.value === "" ? "" : Number(e.target.value))}
                placeholder={`Outside Dhaka — standard ৳${standardDelivery.outsideDhaka}`}
                className={inputClass}
              />
            </div>
          </Field>
        </Panel>

        {canSeePurchaseCost && (
          <Panel title="Purchase cost — admin only" className="mt-4.5">
            <div>
              <Field label="Cost per unit ৳">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  value={purchaseCost}
                  onChange={(e) => setPurchaseCost(e.target.value === "" ? "" : Number(e.target.value))}
                  placeholder="What one unit costs you"
                  aria-label="Purchase cost per unit"
                  className={inputClass}
                />
              </Field>
              <div className="mt-2.5 text-[13px] text-muted">
                {purchaseCost === "" ? (
                  <p className="text-yellow">
                    Not entered yet — until it is, units of this product that sell show as &ldquo;no cost&rdquo; in Finance and profit is overstated.
                  </p>
                ) : (
                  (() => {
                    const sellsFor =
                      discountType && discountValue !== "" && discountValue > 0
                        ? Math.max(discountType === "PERCENT" ? basePrice * (1 - discountValue / 100) : basePrice - discountValue, 0)
                        : basePrice;
                    const margin = sellsFor - purchaseCost;
                    return (
                      <p>
                        Selling at <span className="text-paper">{formatTaka(sellsFor)}</span> leaves{" "}
                        <span className={margin >= 0 ? "text-lime" : "text-error"}>{formatTaka(margin)}</span> per unit
                        {sellsFor > 0 && <> ({Math.round((margin / sellsFor) * 100)}% margin)</>}, before delivery and expenses.
                      </p>
                    );
                  })()
                )}
                <p className="mt-1.5 text-[12px] text-muted-2">
                  What one unit costs you to buy or make — the same for every size and colour. Finance uses it to work out cost of goods and profit
                  for every sale of this product, and it is the starting cost on a stock shipment (Finance → Investments). Only admins can see or change it; it never appears on the storefront.
                </p>
              </div>
            </div>
          </Panel>
        )}

        <Panel title="Tags" className="mt-4.5">
          <div className="flex flex-wrap gap-3">
            <Chk checked={tagNew} onChange={setTagNew} label="New" />
            <Chk checked={tagPreorder} onChange={setTagPreorder} label="Preorder" />
            <Chk checked={tagLimited} onChange={setTagLimited} label="Limited" />
            <Chk checked={tagBestseller} onChange={setTagBestseller} label="Bestseller" />
          </div>
        </Panel>

        <Panel title="Coupons" className="mt-4.5">
          <p className="mb-2.5 text-[12px] text-muted-2">
            Tick the product-locked coupons customers can use on this product. Global coupons already work on every
            product, so they aren&apos;t listed here.
          </p>
          {couponOptions.length === 0 ? (
            <p className="text-[13px] text-muted-2">
              No product-locked coupons yet — create one in{" "}
              <Link href="/admin/discounts" className="text-cyan hover:underline">
                Discounts
              </Link>{" "}
              and choose &ldquo;Product-locked&rdquo;.
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {couponOptions.map((c) => {
                const checked = couponIds.includes(c.id);
                return (
                  <label
                    key={c.id}
                    className={`flex cursor-pointer items-center gap-3 border px-3 py-2 text-sm ${checked ? "border-lime" : "border-line-2"}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setCouponIds((prev) => (e.target.checked ? [...prev, c.id] : prev.filter((id) => id !== c.id)))
                      }
                      className="accent-lime"
                    />
                    <span className="font-impact tracking-[0.5px]">{c.code}</span>
                    <span className="text-muted">{c.benefit}</span>
                    {c.status !== "ACTIVE" && (
                      <span className="ml-auto text-[12px] text-yellow">{COUPON_STATUS_LABEL[c.status]}</span>
                    )}
                  </label>
                );
              })}
            </div>
          )}
        </Panel>

        <Panel title="Manufacturer Information" className="mt-4.5">
          <ManufacturerLinksPanel productId={initial?.id ?? null} initialLinks={initial?.manufacturerLinks ?? []} />
        </Panel>

        <Panel title="Status & SEO" className="mt-4.5">
          <Field label="Status">
            <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className={inputClass}>
              <option value="DRAFT">Draft</option>
              <option value="ACTIVE">Active</option>
            </select>
          </Field>
          <Field label="Slug">
            <input value={slug} onChange={(e) => handleSlugChange(e.target.value)} className={inputClass} />
            <p className="mt-1 text-[12px] text-muted-2">
              {slugTouched ? "This product's URL — /product/" + (slug || "…") + "." : "Auto-filled from the title — edit to override."}
            </p>
          </Field>
          {error && <p className="mb-2 text-[13px] text-error">{error}</p>}
          <button
            onClick={submit}
            disabled={pending}
            className="btn-primary w-full bg-lime px-4 py-2.5 font-impact text-sm text-ink disabled:opacity-50"
          >
            {pending
              ? uploadProgress
                ? describeStage(uploadProgress)
                : "Saving…"
              : "Save product"}
          </button>
          {initial?.id && (
            <>
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                className="mt-2 w-full border border-line-2 px-4 py-2 text-sm text-error hover:border-error"
              >
                Delete product
              </button>
              <ConfirmDialog
                open={confirmingDelete}
                title="Delete this product?"
                confirmLabel="Yes, delete it"
                busyLabel="Deleting…"
                cancelLabel="No, keep it"
                busy={deleting}
                onCancel={() => setConfirmingDelete(false)}
                onConfirm={() => startDelete(() => deleteProduct(initial.id!))}
              >
                <p>
                  You&apos;re about to permanently delete{" "}
                  <strong className="text-paper">{initial.title || "this product"}</strong>
                  {initial.status === "ACTIVE" ? " — it's live on the store right now" : ""}.
                </p>
                <p>
                  Its {images.length} {images.length === 1 ? "photo" : "photos"}, {variants.length}{" "}
                  {variants.length === 1 ? "size/colour row" : "size/colour rows"}, tags, wishlist saves and manufacturer notes are
                  removed. Past orders keep their line items.
                </p>
                <p className="text-error">This can&apos;t be undone. To just hide it, set it to Draft instead.</p>
              </ConfirmDialog>
            </>
          )}
        </Panel>
      </div>
    </div>
  );
}

function Field({ label, className = "", children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={`mb-3 ${className}`}>
      <label className="font-label mb-1.5 block text-[13px] tracking-[1.2px] text-muted">{label}</label>
      {children}
    </div>
  );
}

function NoSubcategoriesHint({ branch }: { branch: string }) {
  return (
    <p className="mt-1.5 text-[13px] text-muted-2">
      No {branch} sub categories yet — add one from{" "}
      <a href="/admin/categories" className="text-cyan hover:underline">
        Categories
      </a>
      .
    </p>
  );
}

function Chk({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="inline-flex items-center gap-1.5 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
}

const inputClass = "w-full border border-line-2 bg-ink px-3 py-2 text-sm outline-none focus:border-lime";
const cellClass = "w-full border border-line-2 bg-ink px-1.5 py-1 text-[13px] outline-none focus:border-lime";
