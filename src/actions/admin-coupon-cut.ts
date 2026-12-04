"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { Prisma } from "@/generated/prisma/client";
import { requireAdminArea } from "@/lib/admin-guard";
import { commissionFor } from "@/lib/coupon-cut";
import { entryDate, todayDhaka } from "@/lib/finance-dates";
import { toNumber } from "@/lib/money";

/**
 * A coupon's owner (an influencer): the cut they were promised and the payments made to them. This is
 * money owed to a person, so it follows Finance's rule — only an account that can open Finance may
 * see or change it (staff can still see what a coupon costs and which orders used it). The rules for
 * what counts are in src/lib/coupon-cut.ts.
 */

export type CutActionResult = { ok: true; message?: string } | { ok: false; error: string };

const fail = (error: string): CutActionResult => ({ ok: false, error });

/** At most two decimals — money, and percentages like 7.25. */
const twoDecimals = (n: number) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6;

const cutSchema = z
  .object({
    discountId: z.string().min(1),
    influencerName: z.string().trim().max(80, "That name is too long."),
    influencerContact: z.string().trim().max(120, "That contact is too long."),
    type: z.enum(["NONE", "PERCENT", "FIXED"]),
    value: z.number().finite().min(0),
    applyToExisting: z.boolean(),
  })
  .superRefine((d, ctx) => {
    if (d.type === "NONE") return;
    if (!d.influencerName) {
      ctx.addIssue({ code: "custom", path: ["influencerName"], message: "Enter who this cut is for (the influencer's name)." });
    }
    if (d.value <= 0) {
      ctx.addIssue({ code: "custom", path: ["value"], message: d.type === "PERCENT" ? "Enter the percentage they were promised." : "Enter the amount they get per order, in tk." });
    } else if (!twoDecimals(d.value)) {
      ctx.addIssue({ code: "custom", path: ["value"], message: "Use at most two decimals." });
    } else if (d.type === "PERCENT" && d.value > 100) {
      ctx.addIssue({ code: "custom", path: ["value"], message: "A percentage can't be more than 100." });
    } else if (d.type === "FIXED" && d.value > 1_000_000) {
      ctx.addIssue({ code: "custom", path: ["value"], message: "That amount per order looks too large." });
    }
  });

export type SaveCutInput = z.input<typeof cutSchema>;

/**
 * Sets who a coupon belongs to and the cut they were promised. The new rate applies to orders placed from
 * now on. `applyToExisting` also works it out again for the orders already placed with this coupon
 * (including ones from before a rate was set) — what was earned changes with it, so what is owed does too.
 */
export async function saveCouponCut(input: SaveCutInput): Promise<CutActionResult> {
  await requireAdminArea("finance");
  const parsed = cutSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the form and try again.");
  const d = parsed.data;

  const coupon = await db.discount.findUnique({ where: { id: d.discountId }, select: { id: true } });
  if (!coupon) return fail("That coupon no longer exists — refresh the page.");

  const type = d.type === "NONE" ? null : d.type;
  const value = type ? d.value : 0;
  let updated = 0;
  try {
    await db.$transaction(
      async (tx) => {
        await tx.discount.update({
          where: { id: d.discountId },
          data: {
            influencerName: d.influencerName || null,
            influencerContact: d.influencerContact || null,
            commissionType: type,
            commissionValue: value,
          },
        });
        if (!d.applyToExisting) return;
        const redemptions = await tx.discountRedemption.findMany({
          where: { discountId: d.discountId },
          select: { id: true, commissionAmount: true, order: { select: { subtotal: true, discountAmount: true } } },
        });
        // Only the ones whose amount actually changes are written, a few hundred per statement.
        const changes: { id: string; amount: number }[] = [];
        for (const r of redemptions) {
          const amount = commissionFor({ type, value }, { subtotal: toNumber(r.order.subtotal), discount: toNumber(r.order.discountAmount) });
          if (Math.abs(amount - toNumber(r.commissionAmount)) > 0.004) changes.push({ id: r.id, amount });
        }
        for (let i = 0; i < changes.length; i += 300) {
          const chunk = changes.slice(i, i + 300);
          await tx.$executeRaw(Prisma.sql`
            UPDATE "DiscountRedemption" AS r SET "commissionAmount" = v.amount
            FROM (VALUES ${Prisma.join(chunk.map((c) => Prisma.sql`(${c.id}::text, ${c.amount}::numeric)`))}) AS v(id, amount)
            WHERE r.id = v.id`);
        }
        updated = changes.length;
      },
      { timeout: 30_000 },
    );
  } catch (e) {
    console.error("saveCouponCut failed", e);
    return fail("Couldn't save that. Try again.");
  }
  revalidatePath("/admin/discounts");
  revalidatePath(`/admin/discounts/${d.discountId}`);
  return {
    ok: true,
    message: d.applyToExisting
      ? updated > 0
        ? `Saved — the cut was worked out again on ${updated} existing ${updated === 1 ? "order" : "orders"}.`
        : "Saved — no existing order needed changing."
      : "Saved — it applies to orders placed from now on.",
  };
}

const payoutSchema = z.object({
  discountId: z.string().min(1),
  amount: z
    .number()
    .finite()
    .positive("Enter how much you paid.")
    .max(100_000_000, "That amount looks too large.")
    .refine(twoDecimals, "Use at most two decimals."),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the date it was paid."),
  method: z.enum(["CASH", "BKASH", "BANK", "CARD", "OTHER"]),
  note: z.string().trim().max(200, "That note is too long.").default(""),
});

export type RecordPayoutInput = z.input<typeof payoutSchema>;

/** Records a payment to the coupon's owner: what is owed drops by that amount. */
export async function recordCouponPayout(input: RecordPayoutInput): Promise<CutActionResult> {
  const admin = await requireAdminArea("finance");
  const parsed = payoutSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the form and try again.");
  const d = parsed.data;
  if (Number.isNaN(entryDate(d.day).getTime())) return fail("Pick the date it was paid.");
  if (d.day > todayDhaka()) return fail("That date is in the future.");

  const coupon = await db.discount.findUnique({ where: { id: d.discountId }, select: { id: true } });
  if (!coupon) return fail("That coupon no longer exists — refresh the page.");

  await db.couponPayout.create({
    data: {
      discountId: d.discountId,
      amount: d.amount,
      paidAt: entryDate(d.day),
      method: d.method,
      note: d.note || null,
      recordedBy: admin.name,
    },
  });
  revalidatePath("/admin/discounts");
  revalidatePath(`/admin/discounts/${d.discountId}`);
  return { ok: true };
}

/** Takes back a payment that was entered by mistake. */
export async function deleteCouponPayout(id: string): Promise<CutActionResult> {
  await requireAdminArea("finance");
  const payout = await db.couponPayout.findUnique({ where: { id }, select: { discountId: true } });
  if (!payout) return { ok: true };
  await db.couponPayout.delete({ where: { id } });
  revalidatePath("/admin/discounts");
  revalidatePath(`/admin/discounts/${payout.discountId}`);
  return { ok: true };
}
