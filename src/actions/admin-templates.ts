"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdminArea } from "@/lib/admin-guard";
import { resetTemplate, saveTemplate, type TemplateResult } from "@/lib/template-store";

async function requireAdmin() {
  return requireAdminArea("templates");
}

function refresh() {
  revalidatePath("/admin/templates");
  revalidatePath("/admin/content"); // the order emails are edited there too
}

export type { TemplateResult };

const saveSchema = z.object({ key: z.string(), body: z.string(), subject: z.string().optional(), enabled: z.boolean() });

/** Saves a template's message text and on/off switch (and its subject line, for the order emails to customers).
 * Who a message goes to is fixed in code, and every {placeholder} has to be one this message offers. */
export async function saveMessageTemplate(input: { key: string; body: string; subject?: string; enabled: boolean }): Promise<TemplateResult> {
  await requireAdmin();
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That didn't go through. Try again." };
  const result = await saveTemplate(parsed.data);
  if (result.ok) refresh();
  return result;
}

/** Throws away the edited wording so the message goes back to its default (its on/off switch is kept). */
export async function resetMessageTemplate(key: string): Promise<TemplateResult> {
  await requireAdmin();
  const result = await resetTemplate(key);
  if (result.ok) refresh();
  return result;
}
