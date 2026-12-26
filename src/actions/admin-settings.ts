"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdminArea } from "@/lib/admin-guard";
import { invalidateSettings } from "@/lib/invalidate";
import { fail, guarded, OK, type Result } from "@/lib/action-errors";
import { parseDeliveryFee } from "@/lib/shipping";
import { getShippingRates, type ChatWidgetSettings, type StoreInfo } from "@/lib/store-settings";
import { sendSetupCheck } from "@/lib/meta-capi";
import { getSiteOrigin } from "@/lib/site-url";

async function requireAdmin() {
  return requireAdminArea("store");
}

export async function saveStoreInfo(info: StoreInfo) {
  await requireAdmin();
  await db.storeSetting.upsert({ where: { key: "store_info" }, update: { value: info }, create: { key: "store_info", value: info } });
  revalidatePath("/admin/settings");
  revalidatePath("/contact");
  invalidateSettings();
}

export async function saveChatWidgetSettings(settings: ChatWidgetSettings) {
  await requireAdmin();
  await db.storeSetting.upsert({
    where: { key: "chat_widget" },
    update: { value: settings },
    create: { key: "chat_widget", value: settings },
  });
  revalidatePath("/admin/settings");
  revalidatePath("/", "layout");
  invalidateSettings();
}

/**
 * Sets the delivery fee a customer pays at checkout, per area. It is the store's standard fee: a product
 * that carries its own delivery charge (Products → edit) keeps it, and orders already placed keep what they
 * were charged. The zone names and delivery times stay as they are — only the fee changes.
 */
export async function saveDeliveryFees(input: { insideDhaka: number | string; outsideDhaka: number | string }): Promise<Result> {
  return guarded("saveDeliveryFees", async () => {
    await requireAdmin();
    const inside = parseDeliveryFee("Inside Dhaka", input?.insideDhaka);
    if (!inside.ok) return fail(inside.error);
    const outside = parseDeliveryFee("Outside Dhaka", input?.outsideDhaka);
    if (!outside.ok) return fail(outside.error);

    const current = await getShippingRates();
    const value = {
      INSIDE_DHAKA: { ...current.INSIDE_DHAKA, cost: inside.fee },
      OUTSIDE_DHAKA: { ...current.OUTSIDE_DHAKA, cost: outside.fee },
    };
    await db.storeSetting.upsert({ where: { key: "shipping_rates" }, update: { value }, create: { key: "shipping_rates", value } });
    revalidatePath("/admin/settings");
    revalidatePath("/checkout");
    revalidatePath("/cart");
    invalidateSettings();
    return OK;
  });
}

/** Settings → Meta ads: sends one test event with this deployment's real Dataset ID and token, and says in words what Meta answered. */
export async function checkMetaSetup(): Promise<{ ok: boolean; message: string }> {
  await requireAdmin();
  try {
    return await sendSetupCheck(await getSiteOrigin());
  } catch {
    return { ok: false, message: "Something went wrong while checking. Try again in a moment." };
  }
}
