import "server-only";
import { db } from "@/lib/db";
import { DEFAULT_RECEIPT_SETTINGS, parseReceiptSettings, type ReceiptSettings } from "@/lib/receipt-settings";

/** The receipt's editable wording, labels and logo choice (Content CMS → Receipt). No row yet = the original wording. */
export async function getReceiptSettings(): Promise<ReceiptSettings> {
  const row = await db.storeSetting.findUnique({ where: { key: "receipt_settings" } });
  return row ? parseReceiptSettings(row.value) : DEFAULT_RECEIPT_SETTINGS;
}

/** The logo uploaded under Content CMS → Brand identity, if there is one. */
export async function getBrandLogoUrl(): Promise<string | null> {
  const row = await db.contentBlock.findUnique({ where: { key: "home_hero" } });
  const url = (row?.data as { logoImageUrl?: unknown } | null | undefined)?.logoImageUrl;
  return typeof url === "string" && url.trim() ? url.trim() : null;
}

/** What a receipt is drawn from besides the order and the store's details: its settings, and the logo picture when it shows one. */
export type ReceiptLook = { settings: ReceiptSettings; logoUrl: string | null };

/** `logoUrl` is only set when the receipt is set to show the uploaded logo AND there is one — otherwise the drawn monogram is shown. */
export async function getReceiptLook(): Promise<ReceiptLook> {
  const settings = await getReceiptSettings();
  return { settings, logoUrl: settings.logo === "brand" ? await getBrandLogoUrl() : null };
}
