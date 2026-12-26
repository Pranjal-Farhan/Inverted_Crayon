import "server-only";
import { db } from "@/lib/db";
import { getMessageContext, sendTemplatedEmail } from "@/lib/messages";
import { looksLikeEmail, type TemplateKey } from "@/lib/message-templates";
import { formatDhaka, itemsList, orderVars } from "@/lib/message-vars";
import { stageChangeTitle, type StageKey } from "@/lib/order-stages";
import { formatTaka, toNumber } from "@/lib/money";
import { METHOD_LABEL } from "@/lib/finance";
import { buildReceiptPdf, type ReceiptOrder } from "@/lib/receipt-pdf";
import { getBrandLogoUrl } from "@/lib/receipt-config";
import { getLogoPng } from "@/lib/receipt-logo";
import type { ReceiptSettings } from "@/lib/receipt-settings";
import { reportPurchase, requestMetaInfo } from "@/lib/meta-capi";
import type { EmailAttachment } from "@/lib/email-provider";
import type { StoreInfo } from "@/lib/store-settings";

/**
 * WHEN each email goes out. Every function here is called from the place the event
 * happens (checkout, an admin action, a signup) and is safe to `await` without a try/catch —
 * sending is best-effort and never throws (see messages.ts). WHAT each message says is the
 * admin-editable template in src/lib/message-templates.ts; this file only supplies the values.
 *
 * Two audiences: the customer, and the brand's official address.
 */

type AdminActor = { name: string | null; email: string; role: "ADMIN" | "STAFF" };

/** "Mitu (Staff)" — who did something, for the brand's order-update emails. */
export function actorLabel(actor: AdminActor): string {
  return `${actor.name ?? actor.email} (${actor.role === "ADMIN" ? "Admin" : "Staff"})`;
}

async function loadOrder(where: { id: string } | { number: string }) {
  return db.order.findUnique({ where, include: { items: true } });
}

/**
 * The order's receipt as a PDF, ready to attach to the order emails (to the customer and to the
 * official address). Built once per event and shared by every email that carries it. If the PDF
 * can't be built the emails still go out, just without it — a receipt must never block a message.
 */
async function receiptAttachments(order: ReceiptOrder, ctx: { store: StoreInfo; receipt: ReceiptSettings }): Promise<EmailAttachment[]> {
  try {
    // The uploaded logo goes on the PDF only when the receipt is set to show it (and it can be fetched — otherwise the monogram).
    const logoUrl = ctx.receipt.logo === "brand" ? await getBrandLogoUrl() : null;
    const logoPng = logoUrl ? await getLogoPng(logoUrl) : null;
    const content = await buildReceiptPdf(order, ctx.store, { settings: ctx.receipt, logoPng });
    return [{ filename: `Receipt-${order.number}.pdf`, content, contentType: "application/pdf" }];
  } catch (e) {
    console.error(`[notifications] receipt PDF for ${order.number} failed — sending without it`, e);
    return [];
  }
}

// ---------------------------------------------------------------------------- orders

/** A new order (or preorder) was placed: confirm to the customer, tell the brand, text the customer. */
export async function notifyOrderPlaced(orderNumber: string) {
  const [order, ctx] = await Promise.all([loadOrder({ number: orderNumber }), getMessageContext()]);
  if (!order || order.source === "RECORDED") return; // a sale recorded by hand has no customer to email and isn't announced
  const vars = orderVars(order, ctx);
  const attachments = await receiptAttachments(order, ctx);

  // Meta's Conversions API: the order counts as a Purchase from the moment it counts as placed. Sent after the response
  // goes out (so the shopper never waits on Meta), and best-effort like the emails below — see src/lib/meta-capi.ts.
  const metaSend = reportPurchase(order, ctx.origin, await requestMetaInfo());

  // Independent of each other, so sent together — with a real mail server each send is a network
  // round trip, and the customer is waiting on the checkout page for all of them.
  await Promise.all([
    metaSend,
    sendTemplatedEmail({ key: stageEmailKey("PLACED", order), to: order.email, vars, relatedOrderId: order.number, attachments }),
    sendTemplatedEmail({
      key: order.isPreorder ? "ADMIN_NEW_PREORDER" : "ADMIN_NEW_ORDER",
      vars,
      relatedOrderId: order.number,
      attachments,
    }),
  ]);
}

/**
 * What became of the email to the customer about a change the admin made:
 * SENT — an email was written (and, if a mail service is connected, accepted by it);
 * FAILED — it was written but the mail service refused it (the outbox row says why);
 * NOT_SENT — the admin wanted it sent but nothing was written (that message is switched off, or the order has no valid address — a sale recorded by hand may have none);
 * SKIPPED — the admin chose not to email (or, for a cancellation, the sale was recorded by hand).
 */
export type CustomerEmail = "SENT" | "FAILED" | "NOT_SENT" | "SKIPPED";

function customerEmailOutcome(requested: boolean, row: { delivery: string } | null): CustomerEmail {
  if (!requested) return "SKIPPED";
  if (!row) return "NOT_SENT";
  return row.delivery === "FAILED" ? "FAILED" : "SENT";
}

/** The customer email each stage has. Putting an order back to Placed sends the order confirmation again. */
export const STAGE_EMAIL: Record<StageKey, TemplateKey> = {
  PLACED: "ORDER_CONFIRMED",
  SHIPPED: "ORDER_SHIPPED",
  OUT_FOR_DELIVERY: "ORDER_OUT_FOR_DELIVERY",
  PAID: "ORDER_PAID",
};

/**
 * Which customer email a stage sends for this order — the one place that is decided, for the website's
 * checkout, a sale recorded by hand, a stage move and "send it again" alike, so the same order gets the
 * same email whichever way it came in. An order that includes a preorder item is sent its own "Preorder
 * placed" email where an ordinary one gets "Order placed"; every later stage is the same for both.
 */
export function stageEmailKey(stage: StageKey, order: { isPreorder: boolean }): TemplateKey {
  return stage === "PLACED" && order.isPreorder ? "PREORDER_CONFIRMED" : STAGE_EMAIL[stage];
}

/**
 * An admin moved the order to another stage: tell the customer (unless the admin chose not to) and
 * the brand. `customerEmail` says what became of the customer's email (see CustomerEmail).
 *
 * A sale recorded by hand is emailed to its customer like any other order — when an address was typed
 * in and the admin leaves the box ticked — but is not announced to the brand: the team made that
 * sale themselves. `notifyBrand: false` sends the customer's email alone (used to send it again).
 */
export async function notifyOrderStage(
  orderId: string,
  from: StageKey | null,
  to: StageKey,
  actor: AdminActor,
  options: { emailCustomer: boolean; notifyBrand?: boolean },
): Promise<{ customerEmail: CustomerEmail }> {
  const [order, ctx] = await Promise.all([loadOrder({ id: orderId }), getMessageContext()]);
  if (!order) return { customerEmail: "SKIPPED" };
  const toCustomer = options.emailCustomer && looksLikeEmail(order.email);
  const toBrand = order.source !== "RECORDED" && options.notifyBrand !== false;
  if (!toCustomer && !toBrand) return { customerEmail: customerEmailOutcome(options.emailCustomer, null) };

  const vars = orderVars(order, ctx);
  const attachments = await receiptAttachments(order, ctx);
  const by = { updatedBy: actorLabel(actor), updatedAt: formatDhaka(new Date()) };

  const customer = toCustomer
    ? sendTemplatedEmail({ key: stageEmailKey(to, order), to: order.email, vars, relatedOrderId: order.number, attachments })
    : Promise.resolve(null);
  const brand = !toBrand
    ? Promise.resolve(null)
    : to === "PAID"
      ? sendTemplatedEmail({ key: "ADMIN_ORDER_DELIVERED", vars: { ...vars, ...by }, relatedOrderId: order.number, attachments })
      : sendTemplatedEmail({
          key: "ADMIN_ORDER_UPDATE",
          vars: {
            ...vars,
            ...by,
            update:
              to === "SHIPPED" || to === "OUT_FOR_DELIVERY"
                ? `${stageChangeTitle(from, to)} (${order.trackingCourier ?? "courier"}, ref ${order.trackingRef ?? "—"})`
                : stageChangeTitle(from, to),
          },
          relatedOrderId: order.number,
          attachments,
        });
  const [sent] = await Promise.all([customer, brand]);
  return { customerEmail: customerEmailOutcome(options.emailCustomer, sent) };
}

/**
 * An admin recorded (or changed) an advance on the order: confirm it to the customer unless told not
 * to, and tell the brand. As with a stage change, a sale recorded by hand is emailed to its customer
 * when it has an address, but not announced to the brand.
 */
export async function notifyAdvanceRecorded(orderId: string, actor: AdminActor, options: { emailCustomer: boolean }): Promise<{ customerEmail: CustomerEmail }> {
  const [order, ctx] = await Promise.all([loadOrder({ id: orderId }), getMessageContext()]);
  if (!order) return { customerEmail: "SKIPPED" };
  const toCustomer = options.emailCustomer && looksLikeEmail(order.email);
  const toBrand = order.source !== "RECORDED";
  if (!toCustomer && !toBrand) return { customerEmail: customerEmailOutcome(options.emailCustomer, null) };

  const vars = orderVars(order, ctx);
  const attachments = await receiptAttachments(order, ctx);
  const how = order.advanceMethod ? ` via ${METHOD_LABEL[order.advanceMethod] ?? order.advanceMethod}` : "";

  const customer = toCustomer
    ? sendTemplatedEmail({ key: "ORDER_ADVANCE_RECEIVED", to: order.email, vars, relatedOrderId: order.number, attachments })
    : Promise.resolve(null);
  const brand = !toBrand
    ? Promise.resolve(null)
    : sendTemplatedEmail({
        key: "ADMIN_ORDER_UPDATE",
        vars: {
          ...vars,
          update: `Advance of ${formatTaka(toNumber(order.advanceAmount))} recorded${how} — balance ${vars.balanceDue}`,
          updatedBy: actorLabel(actor),
          updatedAt: formatDhaka(new Date()),
        },
        relatedOrderId: order.number,
        attachments,
      });
  const [sent] = await Promise.all([customer, brand]);
  return { customerEmail: customerEmailOutcome(options.emailCustomer, sent) };
}

/** Any other change to an order (a refund, an advance taken off) — a short note to the brand. */
export async function notifyOrderUpdated(orderId: string, update: string, actor: AdminActor) {
  const [order, ctx] = await Promise.all([loadOrder({ id: orderId }), getMessageContext()]);
  if (!order || order.source === "RECORDED") return; // a sale recorded by hand has no customer to email and isn't announced
  await sendTemplatedEmail({
    key: "ADMIN_ORDER_UPDATE",
    vars: { ...orderVars(order, ctx), update, updatedBy: actorLabel(actor), updatedAt: formatDhaka(new Date()) },
    relatedOrderId: order.number,
    attachments: await receiptAttachments(order, ctx),
  });
}

/** A customer asked to cancel an order that hasn't shipped: acknowledge to them, tell the brand. */
export async function notifyCancellationRequested(orderId: string, reason: string) {
  const [order, ctx] = await Promise.all([loadOrder({ id: orderId }), getMessageContext()]);
  if (!order || order.source === "RECORDED") return; // a sale recorded by hand has no customer to email and isn't announced
  const vars = { ...orderVars(order, ctx), reason: reason.trim() || "No reason given" };
  const attachments = await receiptAttachments(order, ctx);
  await Promise.all([
    sendTemplatedEmail({ key: "ORDER_CANCELLATION_REQUESTED", to: order.email, vars, relatedOrderId: order.number, attachments }),
    sendTemplatedEmail({ key: "ADMIN_CANCELLATION_REQUEST", vars, relatedOrderId: order.number, attachments }),
  ]);
}

/**
 * An order was cancelled by an admin: confirm it to the customer (with the receipt, which now says
 * Cancelled) and tell the brand what changed. {reason} is what the customer wrote when they asked
 * to cancel, if they did.
 */
export async function notifyOrderCancelled(orderId: string, update: string, actor: AdminActor): Promise<{ customerEmail: CustomerEmail }> {
  const [order, ctx] = await Promise.all([loadOrder({ id: orderId }), getMessageContext()]);
  if (!order || order.source === "RECORDED") return { customerEmail: "SKIPPED" }; // a sale recorded by hand has no customer to email and isn't announced
  const vars = { ...orderVars(order, ctx), reason: order.cancellationReason?.trim() || "No reason given" };
  const attachments = await receiptAttachments(order, ctx);
  const [sent] = await Promise.all([
    sendTemplatedEmail({ key: "ORDER_CANCELLED", to: order.email, vars, relatedOrderId: order.number, attachments }),
    sendTemplatedEmail({
      key: "ADMIN_ORDER_UPDATE",
      vars: { ...vars, update, updatedBy: actorLabel(actor), updatedAt: formatDhaka(new Date()) },
      relatedOrderId: order.number,
      attachments,
    }),
  ]);
  return { customerEmail: customerEmailOutcome(true, sent) };
}

/** A customer asked to return some items from a delivered order. */
export async function notifyReturnRequested(orderId: string, orderItemIds: string[], reason: string) {
  const [order, ctx] = await Promise.all([loadOrder({ id: orderId }), getMessageContext()]);
  if (!order || order.source === "RECORDED") return; // a sale recorded by hand has no customer to email and isn't announced
  const returned = order.items.filter((i) => orderItemIds.includes(i.id));
  await sendTemplatedEmail({
    key: "ADMIN_RETURN_REQUEST",
    vars: { ...orderVars(order, ctx), returnItems: itemsList(returned), reason: reason.trim() || "No reason given" },
    relatedOrderId: order.number,
    attachments: await receiptAttachments(order, ctx),
  });
}

// ---------------------------------------------------------------------------- contact, newsletter, notify-me

/** Contact form: acknowledge to the sender, and forward the message to the brand. */
export async function notifyContactMessage(
  input: { name: string; email: string; message: string },
  options: { acknowledge: boolean } = { acknowledge: true },
) {
  const vars = {
    customerName: oneLine(input.name),
    customerEmail: input.email,
    message: input.message,
    receivedAt: formatDhaka(new Date()),
  };
  if (options.acknowledge) {
    // The acknowledgement goes, from the brand's own address, to whatever address was typed into a
    // public form — so it must not repeat what the sender wrote word for word, or a "name" like
    // "You've won! Claim at prize-site.example" would make the form a spam/phishing relay with the
    // brand's name on it. The brand's own copy below keeps everything exactly as typed.
    await sendTemplatedEmail({
      key: "CONTACT_RECEIVED",
      to: input.email,
      vars: { ...vars, customerName: echoSafeName(input.name), message: echoSafeMessage(input.message) },
    });
  }
  await sendTemplatedEmail({ key: "ADMIN_CONTACT_MESSAGE", vars });
}

/** Control characters and line breaks out, for text that ends up in a subject line. */
function oneLine(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim();
}

/**
 * A name safe to repeat back to an address nobody has verified: letters (any script), spaces,
 * apostrophes and hyphens only — no digits, dots or symbols, so no links, domains or phone numbers —
 * and short. Falls back to "there" ("Hey there — …").
 */
function echoSafeName(name: string): string {
  const cleaned = name.normalize("NFKC").replace(/[^\p{L}\p{M}' -]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim();
  return cleaned || "there";
}

/** The sender's message with links, domains and email addresses taken out, shortened — see echoSafeName. */
function echoSafeMessage(message: string): string {
  const cleaned = message
    .normalize("NFKC")
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ")
    .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+/giu, "[link removed]")
    .replace(/\S+@\S+/gu, "[address removed]")
    .replace(/\b[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.[\p{L}]{2,}\b\S*/gu, "[link removed]")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 280 ? `${cleaned.slice(0, 279).trimEnd()}…` : cleaned;
}

/** Someone joined the newsletter. */
export async function notifyNewsletterSignup(email: string) {
  await sendTemplatedEmail({ key: "WELCOME", to: email, vars: { customerEmail: email } });
}

/** Someone asked to be told when a sold-out size is back — the brand sees what's being asked for. */
export async function notifyNotifyMeSignup(input: { email: string; variantId: string; hasAccount: boolean }) {
  const [variant, ctx] = await Promise.all([
    db.variant.findUnique({ where: { id: input.variantId }, include: { product: { select: { title: true, slug: true } } } }),
    getMessageContext(),
  ]);
  if (!variant) return;
  await sendTemplatedEmail({
    key: "ADMIN_NOTIFY_ME",
    vars: {
      productName: variant.product.title,
      variantLabel: `${variant.size} / ${variant.color}`,
      productUrl: `${ctx.origin}/product/${variant.product.slug}`,
      stockNow: String(variant.stockQty),
      customerEmail: input.email,
      accountType: input.hasAccount ? "Registered customer" : "Guest",
    },
  });
}

// ---------------------------------------------------------------------------- restocks and preorders

/** One customer's "it's back" email — `productSlug` builds the link. */
export async function notifyBackInStock(input: { to: string; productName: string; productSlug: string; variantLabel: string }) {
  const { origin } = await getMessageContext();
  await sendTemplatedEmail({
    key: "BACK_IN_STOCK",
    to: input.to,
    vars: {
      productName: input.productName,
      variantLabel: input.variantLabel,
      productUrl: `${origin}/product/${input.productSlug}`,
    },
  });
}

// ---------------------------------------------------------------------------- accounts and security

/** A customer account was created: tell the brand. */
export async function notifyAccountRegistered(input: {
  name: string | null;
  email: string;
  phone: string | null;
  method: "Email & password" | "Google";
  claimedOrders: number;
}) {
  const name = input.name ?? input.email;
  await sendTemplatedEmail({
    key: "ADMIN_ACCOUNT_REGISTERED",
    vars: {
      customerName: name,
      customerEmail: input.email,
      customerPhone: input.phone ?? "Not given",
      signUpMethod: input.method,
      registeredAt: formatDhaka(new Date()),
      claimedOrders: String(input.claimedOrders),
    },
  });
}

/** An account was locked by repeated failed logins — sent once, at the moment the lock starts. */
export async function notifyLoginLockout(input: {
  email: string;
  role: "Customer" | "Admin" | "Staff";
  attempts: number;
  lockedUntil: Date;
}) {
  await sendTemplatedEmail({
    key: "ADMIN_LOGIN_LOCKOUT",
    vars: {
      accountEmail: input.email,
      accountRole: input.role,
      attempts: String(input.attempts),
      lockedUntil: formatDhaka(input.lockedUntil),
    },
  });
}
