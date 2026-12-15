"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { getAdminForArea } from "@/lib/admin-guard";
import { entryDate, todayDhaka } from "@/lib/finance-dates";
import { afterStockChanged, changeStock, type StockChange } from "@/lib/stock";
import { fail, guarded, OK, UserError, type Result } from "@/lib/action-errors";
import { ACTIVE_STATUSES } from "@/lib/order-stages";
import { heldKinds, lineKinds } from "@/lib/recorded-sale";

/**
 * Sales recorded by hand (Instagram, in person…). A recorded sale is a real Order with
 * source = RECORDED: it has the same statuses, shows under Orders, and its stock moves through the
 * same stock module as a website order — taken when it is recorded, put back if it is cancelled,
 * refunded, edited down or deleted. Only catalogue products can be sold this way, so the stock and
 * the buying cost are always known.
 *
 * A size that is sold out but open to preorder (the website's rule — src/lib/recorded-sale.ts) can be
 * sold too: it is recorded as a preorder line, exactly as the checkout would, and takes no stock.
 */

const METHODS = ["CASH", "BKASH", "BANK", "CARD", "OTHER"] as const;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date.");
const money = (label: string) =>
  z.coerce.number({ error: `${label} must be a number.` }).finite().min(0, `${label} can't be negative.`).max(1_000_000_000, `${label} is too large.`);
const text = (max: number) => z.string().trim().max(max);

const itemSchema = z.object({
  variantId: z.string().min(1, "Choose a product for every line."),
  qty: z.coerce.number({ error: "Quantity must be a number." }).int("Quantity must be a whole number.").min(1, "Quantity must be at least 1.").max(100_000),
  unitPrice: money("Price"),
});

const saleSchema = z.object({
  id: z.string().optional(),
  date: day,
  customerName: text(120).min(1, "Enter the customer's name."),
  customerPhone: text(40),
  customerEmail: text(160).refine((v) => v === "" || /^\S+@\S+\.\S+$/.test(v), "That email address doesn't look right."),
  customerAddress: text(300),
  method: z.enum(METHODS, { error: "Pick how it was paid." }),
  // Where the sale starts. Only used when recording a new one — an existing sale's status moves from its Orders page.
  status: z.enum(["PENDING", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"], { error: "Pick the sale's stage." }),
  paymentReceived: z.boolean(),
  discount: money("Discount"),
  deliveryCharge: money("Delivery charge"),
  notes: text(500),
  items: z.array(itemSchema).min(1, "Add at least one product."),
});

const round2 = (n: number) => Math.round(n * 100) / 100;

async function requireFinance() {
  const admin = await getAdminForArea("finance");
  if (!admin) throw new UserError("Not authorized — recording and editing sales is for admin accounts.");
  return admin;
}

function refresh(orderId?: string) {
  revalidatePath("/admin/finance", "layout");
  revalidatePath("/admin/orders");
  if (orderId) revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/admin/inventory");
}

function newSaleNumber(): string {
  return `MS-${todayDhaka().replace(/-/g, "")}-${Math.floor(1000 + Math.random() * 9000)}`;
}

/** `preorder` / `stock`: how many of the sale's lines were recorded as preorders (no stock taken) and how many took stock. */
export async function saveRecordedSale(_prev: Result | null, formData: FormData): Promise<Result & { orderId?: string; preorder?: number; stock?: number }> {
  return guarded("saveRecordedSale", async () => {
    const admin = await requireFinance();

    let items: unknown;
    try {
      items = JSON.parse(String(formData.get("items") ?? "[]"));
    } catch {
      return fail("The products couldn't be read — reload the page and try again.");
    }
    const parsed = saleSchema.safeParse({
      id: formData.get("id") || undefined,
      date: formData.get("date"),
      customerName: formData.get("customerName") ?? "",
      customerPhone: formData.get("customerPhone") ?? "",
      customerEmail: formData.get("customerEmail") ?? "",
      customerAddress: formData.get("customerAddress") ?? "",
      method: formData.get("method"),
      status: formData.get("status") || "DELIVERED",
      paymentReceived: formData.get("paymentReceived") === "on",
      discount: formData.get("discount") || 0,
      deliveryCharge: formData.get("deliveryCharge") || 0,
      notes: formData.get("notes") ?? "",
      items,
    });
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Check the form and try again.");
    const d = parsed.data;
    // A sale recorded as Paid (stored Delivered) has been paid, whatever the box says.
    const paidAtOnce = d.paymentReceived || d.status === "DELIVERED";

    // The same product on two lines is one line for stock purposes; each keeps its own price.
    const wanted = new Map<string, number>();
    for (const i of d.items) wanted.set(i.variantId, (wanted.get(i.variantId) ?? 0) + i.qty);

    const variants = await db.variant.findMany({
      where: { id: { in: [...wanted.keys()] } },
      select: { id: true, sku: true, size: true, color: true, productId: true, product: { select: { id: true, title: true } } },
    });
    if (variants.length !== wanted.size) return fail("One of the products no longer exists — remove that line and try again.");
    const variantById = new Map(variants.map((v) => [v.id, v]));

    const subtotal = round2(d.items.reduce((s, i) => s + i.qty * i.unitPrice, 0));
    if (d.discount > subtotal) return fail("The discount can't be more than the products come to.");
    const total = round2(subtotal - d.discount + d.deliveryCharge);

    const changes: StockChange[] = [];
    let orderId = d.id ?? "";
    let preorderLines = 0;
    let stockLines = 0;

    await db.$transaction(async (tx) => {
      // When editing: the sale as it is now — what it already took off the shelf, and what it already holds as preorders, stays so.
      const existing = d.id ? await tx.order.findUnique({ where: { id: d.id }, include: { items: true } }) : null;
      if (d.id) {
        if (!existing || existing.source !== "RECORDED") throw new UserError("That sale no longer exists.");
        if (!(ACTIVE_STATUSES as readonly string[]).includes(existing.status)) {
          throw new UserError("This sale was cancelled, refunded or returned, so it can't be edited. Record a new sale instead.");
        }
      }
      const held = heldKinds(existing?.items ?? []);

      // Which sizes are preorders is decided here, on the stock as it is right now — never on what the form showed.
      const states = new Map((await tx.variant.findMany({ where: { id: { in: [...wanted.keys()] } }, select: { id: true, stockQty: true, noPreorder: true } })).map((v) => [v.id, v]));
      const kinds = lineKinds(wanted, states, held);
      const soldOut = [...kinds].filter(([, kind]) => kind === "SOLD_OUT").map(([id]) => variantById.get(id)!);
      if (soldOut.length > 0) {
        const names = soldOut.map((v) => `${v.product.title} (${v.size} / ${v.color})`).join(", ");
        throw new UserError(
          soldOut.length === 1
            ? `${names} is sold out and preorder is switched off for that size, so it can't be sold. Switch preorder on for it (Products → edit the size) or restock it first.`
            : `${names} are sold out and preorder is switched off for those sizes, so they can't be sold. Switch preorder on for them (Products → edit) or restock them first.`,
        );
      }
      const isPreorderSize = (variantId: string) => kinds.get(variantId) === "PREORDER";
      // Only the units that really come off the shelf: a preorder size takes none.
      const stockWanted = new Map([...wanted].filter(([variantId]) => !isPreorderSize(variantId)));

      const lines = d.items.map((i) => {
        const v = variantById.get(i.variantId)!;
        return {
          productId: v.productId,
          variantId: v.id,
          productTitleSnapshot: v.product.title,
          variantLabelSnapshot: `${v.size} / ${v.color}`,
          qty: i.qty,
          unitPrice: i.unitPrice,
          lineTotal: round2(i.qty * i.unitPrice),
          isPreorder: isPreorderSize(v.id),
        };
      });
      preorderLines = lines.filter((l) => l.isPreorder).length;
      stockLines = lines.length - preorderLines;
      const common = {
        subtotal,
        shippingCost: d.deliveryCharge,
        discountAmount: d.discount,
        total,
        email: d.customerEmail,
        phone: d.customerPhone,
        shippingFullName: d.customerName,
        shippingPhone: d.customerPhone,
        shippingLine1: d.customerAddress,
        internalNotes: d.notes || null,
        recordedMethod: d.method,
      };
      const when = entryDate(d.date);

      if (d.id && existing) {
        // Net stock change per size: what the edited sale holds minus what it held before.
        const before = held.stock;
        const after = stockWanted;
        const touched = new Set([...before.keys(), ...after.keys()]);
        // Units coming back first, then units going out — all inside this one transaction, so any refusal undoes everything.
        for (const id of touched) {
          const give = (before.get(id) ?? 0) - (after.get(id) ?? 0);
          if (give > 0) changes.push(await changeStock(tx, { variantId: id, delta: give, reason: "ORDER_RESTORED", orderId: d.id, orderNumber: existing.number, note: "Recorded sale edited", actorEmail: admin.email }));
        }
        for (const id of touched) {
          const take = (after.get(id) ?? 0) - (before.get(id) ?? 0);
          if (take > 0) changes.push(await changeStock(tx, { variantId: id, delta: -take, reason: "ORDER_PLACED", orderId: d.id, orderNumber: existing.number, note: "Recorded sale edited", actorEmail: admin.email }));
        }
        await tx.orderItem.deleteMany({ where: { orderId: d.id } });
        await tx.order.update({
          where: { id: d.id },
          data: {
            ...common,
            isPreorder: preorderLines > 0,
            createdAt: when,
            // A sale that is already Paid (stored Delivered) keeps its delivery day in step with its sale date,
            // and has been paid by definition.
            ...(existing.status === "DELIVERED" ? { deliveredAt: when } : {}),
            paymentStatus: d.paymentReceived || existing.status === "DELIVERED" ? "PAID" : "PENDING",
            cashCollectedAt: d.paymentReceived || existing.status === "DELIVERED" ? when : null,
            items: { create: lines },
          },
        });
        return;
      }

      let number = "";
      for (let attempt = 0; attempt < 8 && !number; attempt++) {
        const candidate = newSaleNumber();
        if (!(await tx.order.findUnique({ where: { number: candidate }, select: { id: true } }))) number = candidate;
      }
      if (!number) throw new UserError("Couldn't make a sale number — try again.");

      const created = await tx.order.create({
        data: {
          ...common,
          number,
          source: "RECORDED",
          recordedBy: admin.email,
          status: d.status,
          isPreorder: preorderLines > 0,
          paymentMethod: "COD", // placeholder: the real method is recordedMethod
          paymentStatus: paidAtOnce ? "PAID" : "PENDING",
          shippingZone: "INSIDE_DHAKA",
          shippingArea: "",
          shippingDistrict: "",
          shippingPostcode: "",
          createdAt: when,
          deliveredAt: d.status === "DELIVERED" ? when : null,
          cashCollectedAt: paidAtOnce ? when : null,
          items: { create: lines },
        },
      });
      orderId = created.id;
      for (const [variantId, qty] of stockWanted) {
        changes.push(await changeStock(tx, { variantId, delta: -qty, reason: "ORDER_PLACED", orderId: created.id, orderNumber: number, note: "Recorded sale", actorEmail: admin.email }));
      }
    });

    await afterStockChanged(changes);
    refresh(orderId);
    return { ok: true, error: "", orderId, preorder: preorderLines, stock: stockLines };
  });
}

/** Deletes recorded sales, putting back the stock of any that still held it. Each is handled on its own; refusals are reported by name. */
export async function deleteRecordedSales(ids: string[]): Promise<Result> {
  return guarded("deleteRecordedSales", async () => {
    const admin = await requireFinance();
    const changes: StockChange[] = [];
    const problems: string[] = [];
    let deleted = 0;
    for (const id of ids) {
      try {
        await db.$transaction(async (tx) => {
          const order = await tx.order.findUnique({ where: { id }, include: { items: true } });
          if (!order) return; // already gone: deleting is idempotent
          if (order.source !== "RECORDED") throw new UserError("Only recorded sales can be deleted here — website orders are kept (cancel or refund them from Orders).");
          // Only a sale that still holds its stock gives it back: cancelled and refunded ones already did.
          if ((ACTIVE_STATUSES as readonly string[]).includes(order.status)) {
            // (heldKinds: preorder lines and lines without a size took no stock, so there is nothing to give back for them.)
            for (const [variantId, qty] of heldKinds(order.items).stock) {
              changes.push(await changeStock(tx, { variantId, delta: qty, reason: "ORDER_RESTORED", orderId: id, orderNumber: order.number, note: "Recorded sale deleted", actorEmail: admin.email }));
            }
          }
          await tx.order.delete({ where: { id } });
        });
        deleted += 1;
      } catch (e) {
        if (e instanceof UserError) problems.push(e.message);
        else throw e;
      }
    }
    await afterStockChanged(changes);
    refresh();
    if (problems.length === 0) return OK;
    return fail(`${deleted ? `Deleted ${deleted}. ` : ""}${problems.join(" ")}`);
  });
}

export async function deleteRecordedSale(id: string): Promise<Result> {
  return deleteRecordedSales([id]);
}

/**
 * Takes website orders out of (or puts them back into) every finance report. The order itself —
 * its page, the customer's view, the stock — is untouched; only the money figures change.
 */
export async function setOrdersExcludedFromFinance(ids: string[], excluded: boolean): Promise<Result> {
  return guarded("setOrdersExcludedFromFinance", async () => {
    await requireFinance();
    const found = await db.order.updateMany({ where: { id: { in: ids } }, data: { excludeFromFinance: excluded } });
    if (found.count === 0) return fail("Those orders no longer exist — reload the page.");
    refresh();
    return OK;
  });
}
