"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdminArea } from "@/lib/admin-guard";
import { uploadToImgBb } from "@/lib/imgbb";
import { invalidateContent } from "@/lib/invalidate";
import { normalizeHeroSlideshow, type HeroData } from "@/lib/hero-defaults";
import { parseFeaturedDrop, type FeaturedDropData } from "@/lib/featured-drop-defaults";
import type { GenderHeroData } from "@/lib/gender-hero-defaults";
import type { GenderCardsData } from "@/lib/gender-cards-defaults";
import { MARQUEE_MIN_LINES, MARQUEE_MAX_LINES, type MarqueeData } from "@/lib/marquee-defaults";
import { CMS_EMAIL_KEYS } from "@/lib/message-templates";
import { resetTemplate, saveTemplate, type TemplateResult } from "@/lib/template-store";
import { fail, guarded, OK, type Result } from "@/lib/action-errors";
import { invalidateSettings } from "@/lib/invalidate";
import { getStoreInfo } from "@/lib/store-settings";
import { checkReceiptSettings, checkStoreDetails } from "@/lib/receipt-settings";

async function requireAdmin() {
  return requireAdminArea("content");
}

export async function saveHomeHero(input: HeroData) {
  await requireAdmin();
  // The slideshow settings are forced into range here, so whatever the form sends, only a source,
  // a count of 3–20 and a de-duplicated list of at most 20 product ids can ever be stored.
  const data: HeroData = { ...input, ...normalizeHeroSlideshow(input) };
  await db.contentBlock.upsert({ where: { key: "home_hero" }, update: { data }, create: { key: "home_hero", data } });
  revalidatePath("/");
  revalidatePath("/admin/content");
  invalidateContent();
}

async function writeFeaturedDrop(data: FeaturedDropData) {
  await db.contentBlock.upsert({
    where: { key: "home_featured_drop" },
    update: { data },
    create: { key: "home_featured_drop", data },
  });
  revalidatePath("/");
  revalidatePath("/admin/content");
  invalidateContent();
}

/** Which product the Featured drop shows (null = the newest one). The on/off switch is left as it is. */
export async function saveFeaturedDrop(productId: string | null) {
  await requireAdmin();
  const current = parseFeaturedDrop((await db.contentBlock.findUnique({ where: { key: "home_featured_drop" } }))?.data);
  await writeFeaturedDrop({ productId: productId || null, enabled: current.enabled });
}

/** The Featured drop on/off switch. Off removes the whole section from the homepage; the chosen product is kept. */
export async function setFeaturedDropEnabled(enabled: boolean) {
  await requireAdmin();
  const current = parseFeaturedDrop((await db.contentBlock.findUnique({ where: { key: "home_featured_drop" } }))?.data);
  await writeFeaturedDrop({ productId: current.productId, enabled: enabled === true });
}

// Same reasoning as admin-products.ts's MAX_IMAGE_BYTES — 20MB leaves headroom under ImgBB's own
// ~32MB free-tier cap while covering a high-resolution upload the old 8MB cap used to reject.
const MAX_SITE_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_HERO_IMAGES = 8;
const REJECTED_IMAGE_TYPES = new Set(["image/svg+xml"]);

async function saveSiteImage(file: File): Promise<string> {
  return uploadToImgBb(file);
}

export type UploadSiteImageResult = { ok: true; url: string } | { ok: false; error: string };

export async function uploadLogoImage(formData: FormData): Promise<UploadSiteImageResult> {
  await requireAdmin();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "No file received." };
  if (file.size > MAX_SITE_IMAGE_BYTES) return { ok: false, error: `Image must be under ${MAX_SITE_IMAGE_BYTES / (1024 * 1024)}MB.` };
  if (!file.type.startsWith("image/") || REJECTED_IMAGE_TYPES.has(file.type)) {
    return { ok: false, error: "Only JPG, PNG, WEBP, GIF or AVIF images are accepted." };
  }
  let url: string;
  try {
    url = await saveSiteImage(file);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Image upload failed." };
  }
  revalidatePath("/");
  revalidatePath("/admin/content");
  return { ok: true, url };
}

const GENDER_HERO_KEY: Record<"MEN" | "WOMEN", string> = { MEN: "men_hero", WOMEN: "women_hero" };

export async function saveGenderHero(gender: "MEN" | "WOMEN", data: GenderHeroData) {
  await requireAdmin();
  const key = GENDER_HERO_KEY[gender];
  await db.contentBlock.upsert({ where: { key }, update: { data }, create: { key, data } });
  revalidatePath(`/${gender.toLowerCase()}`);
  revalidatePath("/admin/content");
  invalidateContent();
}

export async function uploadGenderHeroImage(gender: "MEN" | "WOMEN", formData: FormData): Promise<UploadSiteImageResult> {
  await requireAdmin();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "No file received." };
  if (file.size > MAX_SITE_IMAGE_BYTES) return { ok: false, error: `Image must be under ${MAX_SITE_IMAGE_BYTES / (1024 * 1024)}MB.` };
  if (!file.type.startsWith("image/") || REJECTED_IMAGE_TYPES.has(file.type)) {
    return { ok: false, error: "Only JPG, PNG, WEBP, GIF or AVIF images are accepted." };
  }
  let url: string;
  try {
    url = await saveSiteImage(file);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Image upload failed." };
  }
  revalidatePath(`/${gender.toLowerCase()}`);
  revalidatePath("/admin/content");
  return { ok: true, url };
}

export type SaveMarqueeResult = { ok: true } | { ok: false; error: string };

export async function saveMarquee(data: MarqueeData): Promise<SaveMarqueeResult> {
  await requireAdmin();
  const lines = data.lines.map((l) => l.trim()).filter(Boolean);
  if (lines.length < MARQUEE_MIN_LINES || lines.length > MARQUEE_MAX_LINES) {
    return { ok: false, error: `Enter between ${MARQUEE_MIN_LINES} and ${MARQUEE_MAX_LINES} headlines.` };
  }
  await db.contentBlock.upsert({
    where: { key: "home_marquee" },
    update: { data: { lines } },
    create: { key: "home_marquee", data: { lines } },
  });
  revalidatePath("/");
  revalidatePath("/admin/content");
  invalidateContent();
  return { ok: true };
}

export async function saveGenderCards(data: GenderCardsData) {
  await requireAdmin();
  await db.contentBlock.upsert({
    where: { key: "home_gender_cards" },
    update: { data },
    create: { key: "home_gender_cards", data },
  });
  revalidatePath("/");
  revalidatePath("/admin/content");
  invalidateContent();
}

export async function uploadGenderCardImage(which: "male" | "female", formData: FormData): Promise<UploadSiteImageResult> {
  await requireAdmin();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "No file received." };
  if (file.size > MAX_SITE_IMAGE_BYTES) return { ok: false, error: `Image must be under ${MAX_SITE_IMAGE_BYTES / (1024 * 1024)}MB.` };
  if (!file.type.startsWith("image/") || REJECTED_IMAGE_TYPES.has(file.type)) {
    return { ok: false, error: "Only JPG, PNG, WEBP, GIF or AVIF images are accepted." };
  }
  let url: string;
  try {
    url = await saveSiteImage(file);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Image upload failed." };
  }
  revalidatePath("/");
  revalidatePath("/admin/content");
  return { ok: true, url };
}

export type UploadHeroImagesResult =
  | { ok: true; urls: string[]; failed: { name: string; error: string }[] }
  | { ok: false; error: string };

/** Each file uploads independently, same reasoning as addProductImage() in src/lib/product-images.ts — one bad or
 * oversized file in the batch no longer discards every other file alongside it. */
export async function uploadHeroImages(formData: FormData): Promise<UploadHeroImagesResult> {
  await requireAdmin();
  const files = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) return { ok: false, error: "No files received." };
  if (files.length > MAX_HERO_IMAGES) return { ok: false, error: `Upload at most ${MAX_HERO_IMAGES} images at a time.` };

  const failed: { name: string; error: string }[] = [];
  const acceptedFiles: File[] = [];
  for (const file of files) {
    if (!file.type.startsWith("image/") || REJECTED_IMAGE_TYPES.has(file.type)) {
      failed.push({ name: file.name, error: "Only JPG, PNG, WEBP, GIF or AVIF images are accepted." });
    } else if (file.size > MAX_SITE_IMAGE_BYTES) {
      failed.push({ name: file.name, error: `Over the ${MAX_SITE_IMAGE_BYTES / (1024 * 1024)}MB per-image limit.` });
    } else {
      acceptedFiles.push(file);
    }
  }
  if (acceptedFiles.length === 0) {
    return { ok: false, error: failed.map((f) => `"${f.name}": ${f.error}`).join(" ") };
  }

  const results = await Promise.allSettled(acceptedFiles.map((f) => saveSiteImage(f)));
  const urls: string[] = [];
  results.forEach((result, index) => {
    if (result.status === "fulfilled") urls.push(result.value);
    else failed.push({ name: acceptedFiles[index].name, error: result.reason instanceof Error ? result.reason.message : "Upload failed." });
  });

  if (urls.length === 0) {
    return { ok: false, error: failed.map((f) => `"${f.name}": ${f.error}`).join(" ") };
  }
  revalidatePath("/");
  revalidatePath("/admin/content");
  return { ok: true, urls, failed };
}

// ------------------------------------------------------------------------------ order emails and preorder emails

const NOT_AN_ORDER_EMAIL: TemplateResult = { ok: false, error: "That isn't one of the order or preorder emails." };

function refreshEmails() {
  revalidatePath("/admin/content");
  revalidatePath("/admin/templates"); // the same messages are listed there too
}

/**
 * Saves one of the order emails (the ones customers get as their order moves between stages, an
 * advance is recorded, or an order is cancelled) or one of the preorder emails: its message and its
 * on/off switch, and its subject where that can be changed (not the team's preorder note, whose subject
 * is fixed). It writes the same record as the Templates page, so both always agree.
 */
export async function saveOrderEmail(input: { key: string; subject?: string; body: string; enabled: boolean }): Promise<TemplateResult> {
  await requireAdmin();
  if (!(CMS_EMAIL_KEYS as readonly string[]).includes(input.key)) return NOT_AN_ORDER_EMAIL;
  const result = await saveTemplate({
    key: input.key,
    ...(input.subject !== undefined ? { subject: String(input.subject) } : {}),
    body: String(input.body ?? ""),
    enabled: input.enabled === true,
  });
  if (result.ok) refreshEmails();
  return result;
}

/** Puts an order email's subject and message back to the defaults; its on/off switch is kept. */
export async function resetOrderEmail(key: string): Promise<TemplateResult> {
  await requireAdmin();
  if (!(CMS_EMAIL_KEYS as readonly string[]).includes(key)) return NOT_AN_ORDER_EMAIL;
  const result = await resetTemplate(key);
  if (result.ok) refreshEmails();
  return result;
}

// ------------------------------------------------------------------------------ the receipt

function refreshReceipt() {
  revalidatePath("/admin/content");
  revalidatePath("/admin/settings"); // the store's details are shown there too
  revalidatePath("/contact");
}

/**
 * Saves the receipt's wording and labels (what every receipt says — the printable page, the PDF on the emails and the
 * text receipt in them) and the store's details at the top of it. The details are the store's own record, the same one
 * Settings → Store edits, so both places always agree; they are only written when they changed. Orders already placed
 * are not affected as such — a receipt is drawn from the settings each time it is opened or sent.
 */
export async function saveReceipt(input: {
  settings: unknown;
  store: { name: string; address: string; phone: string; email: string };
}): Promise<Result> {
  return guarded("saveReceipt", async () => {
    await requireAdmin();
    await requireAdminArea("store"); // the store's details are a Settings → Store matter too
    const settings = checkReceiptSettings(input?.settings);
    if (!settings.ok) return fail(settings.error);
    const details = checkStoreDetails(input?.store);
    if (!details.ok) return fail(details.error);

    await db.storeSetting.upsert({
      where: { key: "receipt_settings" },
      update: { value: settings.settings },
      create: { key: "receipt_settings", value: settings.settings },
    });
    const current = await getStoreInfo();
    const changed = (["name", "address", "phone", "email"] as const).some((k) => current[k] !== details.details[k]);
    if (changed) {
      const value = { ...current, ...details.details };
      await db.storeSetting.upsert({ where: { key: "store_info" }, update: { value }, create: { key: "store_info", value } });
      invalidateSettings();
    }
    refreshReceipt();
    return OK;
  });
}

/** Puts the receipt back to its original wording, labels and logo. The store's details at the top are left as they are. */
export async function resetReceipt(): Promise<Result> {
  return guarded("resetReceipt", async () => {
    await requireAdmin();
    await db.storeSetting.deleteMany({ where: { key: "receipt_settings" } });
    refreshReceipt();
    return OK;
  });
}
