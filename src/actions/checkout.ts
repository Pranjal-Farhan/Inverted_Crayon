"use server";

import { z } from "zod";
import { db } from "@/lib/db";
import { Prisma, type Discount } from "@/generated/prisma/client";
import { toNumber } from "@/lib/money";
import { generateOrderNumber } from "@/lib/order-number";
import { claimCouponUse, evaluateCoupon, isFirstOrder } from "@/lib/coupon";
import { commissionFor } from "@/lib/coupon-cut";
import { getShippingRates } from "@/lib/store-settings";
import { resolveShippingCost } from "@/lib/shipping";
import { getCustomerSession } from "@/lib/session";
import { variantUnitPrice } from "@/lib/product-view";
import { notifyOrderPlaced } from "@/lib/notifications";
import { getSiteOrigin } from "@/lib/site-url";
import { cancelUnpaidGatewayOrder, type GatewayMethod } from "@/lib/payments/settle";
import { bkashConfigured, createBkashPayment } from "@/lib/payments/bkash";
import { sslcommerzConfigured, initSslcommerzSession } from "@/lib/payments/sslcommerz";
import { afterStockChanged, changeStock, StockError, type StockChange } from "@/lib/stock";
import { RATE_LIMITED_MESSAGE, RATE_LIMITS, consumeRateLimitForClient } from "@/lib/rate-limit";

const MAX_ORDER_NUMBER_ATTEMPTS = 5;
/** Same cap the product page puts on a preorder line (AddToCartForm) — in-stock lines are capped by stock. */
const MAX_PREORDER_QTY = 99;

/** Thrown inside the checkout transaction for expected, user-facing failures (stock/discount raced out from under this order) — rolls back and surfaces as a normal error, not a crash. */
class CheckoutConflictError extends Error {}

// Upper bounds as well as lower ones: this is a public endpoint, and everything here ends up in the
// database, the admin screens and the order emails.
const checkoutSchema = z.object({
  email: z.email().max(254),
  phone: z.string().min(6).max(30),
  shipping: z.object({
    fullName: z.string().min(2).max(100),
    phone: z.string().min(6).max(30),
    line1: z.string().min(4).max(200),
    area: z.string().min(2).max(100),
    district: z.string().min(2).max(100),
    postcode: z.string().min(3).max(20),
    country: z.string().min(2).max(60),
  }),
  shippingZone: z.enum(["INSIDE_DHAKA", "OUTSIDE_DHAKA"]),
  paymentMethod: z.enum(["BKASH", "SSLCOMMERZ", "COD"]),
  promoCode: z.string().max(64).nullable().optional(),
  preorderShipMode: z.enum(["together", "split"]).default("together"),
  lines: z
    .array(z.object({ variantId: z.string().min(1).max(64), qty: z.number().int().positive().max(999) }))
    .min(1)
    .max(50),
});

export type CheckoutInput = z.infer<typeof checkoutSchema>;
export type CheckoutResult =
  | { ok: true; orderNumber: string; redirectUrl?: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

export async function placeOrder(input: CheckoutInput): Promise<CheckoutResult> {
  // Every order holds stock until someone deals with it, so a script placing fake cash-on-delivery
  // orders could empty the shop — capped per client (loosely: shoppers share mobile-carrier IPs).
  if (!(await consumeRateLimitForClient(RATE_LIMITS.placeOrderIp))) {
    return { ok: false, error: RATE_LIMITED_MESSAGE };
  }
  const parsed = checkoutSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "That didn't go through. Check the fields in red and try again." };
  }
  const data = parsed.data;

  // bKash and card/mobile banking (SSLCommerz) are commented out for now (see CheckoutView.tsx's
  // matching removal from availableMethods) — COD is the only method on offer, enforced here too
  // so a direct call can't bypass the checkout page's own UI-level restriction.
  if (data.paymentMethod === "BKASH" || data.paymentMethod === "SSLCOMMERZ") {
    return { ok: false, error: "That payment method isn't available right now — please choose cash on delivery." };
  }

  // Only products that are actually on sale: a draft (unpublished) product can't be bought, even by
  // someone who has got hold of its variant ids.
  const variants = await db.variant.findMany({
    where: { id: { in: data.lines.map((l) => l.variantId) }, product: { status: "ACTIVE" } },
    include: { product: true },
  });
  if (variants.length !== data.lines.length) {
    return { ok: false, error: "Something in your bag is no longer available." };
  }

  const rates = await getShippingRates();

  let subtotal = 0;
  let hasPreorder = false;
  let preorderHoldback = 0; // sum of (unitPrice - advance) * qty across preorder lines — the only part that can become COD
  const couponLines: { productId: string; lineTotal: number }[] = [];
  const orderItemsData: {
    productId: string;
    variantId: string;
    productTitleSnapshot: string;
    variantLabelSnapshot: string;
    qty: number;
    unitPrice: number;
    lineTotal: number;
    isPreorder: boolean;
    preorderAdvanceAmount: number | null;
  }[] = [];

  for (const line of data.lines) {
    const variant = variants.find((v) => v.id === line.variantId)!;
    const product = variant.product;
    // Server-authoritative: a variant is a preorder the moment it's out of stock AND the admin
    // has configured an advance for it (§ preorder philosophy) — never trust anything the client
    // claims about preorder status.
    const isPreorder = variant.stockQty <= 0 && variant.preorderAdvanceAmount != null;

    if (!isPreorder && variant.stockQty < line.qty) {
      return { ok: false, error: `Not enough stock for ${product.title} (${variant.size}/${variant.color}).` };
    }
    if (isPreorder && line.qty > MAX_PREORDER_QTY) {
      return { ok: false, error: `You can preorder up to ${MAX_PREORDER_QTY} of ${product.title} (${variant.size}/${variant.color}).` };
    }

    const unitPrice = variantUnitPrice(variant, product);

    const lineTotal = Math.round(unitPrice * line.qty * 100) / 100;
    subtotal += lineTotal;
    couponLines.push({ productId: product.id, lineTotal });
    hasPreorder = hasPreorder || isPreorder;

    // Clamp defensively — an advance can never exceed the unit price even if misconfigured.
    const advancePerUnit = isPreorder ? Math.min(Math.max(toNumber(variant.preorderAdvanceAmount ?? 0), 0), unitPrice) : null;
    if (isPreorder) {
      preorderHoldback += (unitPrice - (advancePerUnit ?? 0)) * line.qty;
    }

    orderItemsData.push({
      productId: product.id,
      variantId: variant.id,
      productTitleSnapshot: product.title,
      variantLabelSnapshot: `${variant.size} / ${variant.color}`,
      qty: line.qty,
      unitPrice,
      lineTotal,
      isPreorder,
      preorderAdvanceAmount: advancePerUnit,
    });
  }
  subtotal = Math.round(subtotal * 100) / 100;
  preorderHoldback = Math.round(preorderHoldback * 100) / 100;

  const session = await getCustomerSession();

  let discountAmount = 0;
  let freeShipping = false;
  let appliedCoupon: Discount | null = null;
  if (data.promoCode) {
    // The customer saw this coupon's effect on the page before paying, so a coupon that no longer
    // holds is an error to surface — never something to silently drop and charge a different total.
    const evaluation = await evaluateCoupon({
      code: data.promoCode,
      lines: couponLines,
      isFirstOrder: await isFirstOrder(session?.customerId, data.email),
    });
    if (!evaluation.ok) return { ok: false, error: evaluation.reason };
    discountAmount = evaluation.itemDiscount;
    freeShipping = evaluation.freeShipping;
    appliedCoupon = evaluation.coupon;
  }

  // Per-product shipping override (admin-products.ts) — a cart mixing several such products ships
  // as one shipment, so the highest override among the lines applies; falls back to the store's
  // flat per-zone rate when nothing in the cart overrides it. Same helper CheckoutView.tsx uses
  // for the number shown pre-payment, so what's shown always matches what's charged.
  const deliveryOverrides = data.lines.map((line) => {
    const variant = variants.find((v) => v.id === line.variantId)!;
    return {
      deliveryChargeInsideDhaka:
        variant.product.deliveryChargeInsideDhaka != null ? toNumber(variant.product.deliveryChargeInsideDhaka) : null,
      deliveryChargeOutsideDhaka:
        variant.product.deliveryChargeOutsideDhaka != null ? toNumber(variant.product.deliveryChargeOutsideDhaka) : null,
    };
  });
  const regularShippingCost = resolveShippingCost(deliveryOverrides, data.shippingZone, rates);
  const shippingCost = freeShipping ? 0 : regularShippingCost;
  const total = Math.max(Math.round((subtotal - discountAmount + shippingCost) * 100) / 100, 0);

  // advanceAmount is "how much was actually captured online" — for COD, that's always 0 (nothing
  // is charged through a gateway, the whole order is collected at delivery), whatever the
  // preorder holdback math would otherwise suggest. Only the held-back portion of preorder items
  // can ever be deferred to COD when paying online; shipping/discount/non-preorder lines are
  // always part of what's charged then.
  const advanceAmount =
    data.paymentMethod === "COD" ? 0 : Math.max(Math.round((total - preorderHoldback) * 100) / 100, 0);
  const balanceDue = Math.max(Math.round((total - advanceAmount) * 100) / 100, 0);
  const advancePercent = hasPreorder && total > 0 ? Math.round((advanceAmount / total) * 100) : null;

  // Only redirect to a real gateway when that gateway is actually configured — otherwise fall
  // back to the app's existing mocked instant-paid behavior (unchanged from before this
  // integration existed), so local dev keeps working with zero external credentials.
  // paymentMethod is narrowed to "COD" by the early rejection above, which makes these two
  // comparisons always false — cast back to string so this stays intact (not dead code to TS)
  // for when bKash/SSLCommerz are re-enabled.
  const usesLiveGateway =
    ((data.paymentMethod as string) === "BKASH" && bkashConfigured()) ||
    ((data.paymentMethod as string) === "SSLCOMMERZ" && sslcommerzConfigured());
  // The mocked instant-paid flow is a development convenience only: in production an online method
  // with no gateway behind it would hand out orders marked paid that nobody paid for.
  if ((data.paymentMethod as string) !== "COD" && !usesLiveGateway && process.env.NODE_ENV === "production") {
    return { ok: false, error: "That payment method isn't available right now — please choose cash on delivery." };
  }
  const initialStatus = data.paymentMethod === "COD" || usesLiveGateway ? "PENDING" : "PAID";

  let orderNumber = "";
  let succeeded = false;
  const stockChanges: StockChange[] = [];

  for (let attempt = 1; attempt <= MAX_ORDER_NUMBER_ATTEMPTS && !succeeded; attempt++) {
    orderNumber = generateOrderNumber();
    try {
      await db.$transaction(async (tx) => {
        // Guarded, atomic decrement: only succeeds if enough stock is still there at write time.
        // Without the `gte` guard, two concurrent checkouts for the last unit could both pass the
        // earlier read-time check and both commit a decrement, overselling.
        stockChanges.length = 0; // a retry after an order-number collision starts clean
        for (const item of orderItemsData) {
          if (!item.isPreorder) {
            try {
              stockChanges.push(
                await changeStock(tx, { variantId: item.variantId, delta: -item.qty, reason: "ORDER_PLACED", orderNumber, note: "Website order" }),
              );
            } catch (e) {
              if (e instanceof StockError) {
                throw new CheckoutConflictError(
                  `Not enough stock left for ${item.productTitleSnapshot} (${item.variantLabelSnapshot}). Update your bag and try again.`,
                );
              }
              throw e;
            }
          }
        }

        // The coupon's shared usage budget — claimed with a guarded update so two checkouts racing
        // for its last remaining use can't both win.
        if (appliedCoupon && !(await claimCouponUse(tx, appliedCoupon))) {
          throw new CheckoutConflictError("That coupon just ran out or was switched off. Remove it and try again.");
        }

        await tx.order.create({
          data: {
            number: orderNumber,
            email: data.email,
            phone: data.phone,
            customerId: session?.customerId,
            status: initialStatus,
            subtotal,
            shippingCost,
            discountAmount,
            total,
            paymentMethod: data.paymentMethod,
            paymentStatus: initialStatus === "PAID" ? "PAID" : "PENDING",
            advancePercent,
            advanceAmount,
            balanceDue,
            shippingZone: data.shippingZone,
            shippingFullName: data.shipping.fullName,
            shippingPhone: data.shipping.phone,
            shippingLine1: data.shipping.line1,
            shippingArea: data.shipping.area,
            shippingDistrict: data.shipping.district,
            shippingPostcode: data.shipping.postcode,
            shippingCountry: data.shipping.country,
            isPreorder: hasPreorder,
            preorderShipMode: hasPreorder ? data.preorderShipMode : null,
            discountCode: appliedCoupon?.code ?? null,
            // One ledger row per coupon order: the value of the benefit — what came off the items,
            // or the delivery charge a free-delivery coupon waived (Order.discountAmount stays 0
            // for those, the waiver is just a shippingCost of 0).
            couponRedemption: appliedCoupon
              ? {
                  create: {
                    discountId: appliedCoupon.id,
                    amount: freeShipping ? regularShippingCost : discountAmount,
                    // What this order earns the coupon's owner, fixed now at the rate the coupon has today.
                    commissionAmount: commissionFor(
                      { type: appliedCoupon.commissionType, value: toNumber(appliedCoupon.commissionValue) },
                      { subtotal, discount: discountAmount },
                    ),
                  },
                }
              : undefined,
            items: { create: orderItemsData },
          },
        });

      });
      succeeded = true;
    } catch (e) {
      if (e instanceof CheckoutConflictError) {
        return { ok: false, error: e.message };
      }
      const isOrderNumberCollision =
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === "P2002" &&
        (e.meta?.target as string[] | undefined)?.includes("number");
      if (!isOrderNumberCollision || attempt === MAX_ORDER_NUMBER_ATTEMPTS) {
        console.error("placeOrder failed", e);
        return { ok: false, error: "We couldn't complete your order just now. Please try again — you have not been charged." };
      }
      // else: order-number collision with attempts left — loop retries with a freshly generated number.
    }
  }

  // Stock was just decremented (non-preorder lines) inside the transaction above, which can flip
  // a sold-out/preorder badge on every public page that shows these products. Reads above this
  // point all went straight to the DB per ground rule 3 — this invalidation only affects what the
  // *next* visitor sees, never this order's own pricing/stock.
  // (afterStockChanged also refreshes the storefront caches and the admin Inventory screen.)
  await afterStockChanged(stockChanges);

  if (usesLiveGateway) {
    const order = await db.order.findUniqueOrThrow({ where: { number: orderNumber } });
    try {
      const origin = await getSiteOrigin();
      if ((data.paymentMethod as string) === "BKASH") {
        const { bkashURL, paymentID } = await createBkashPayment({
          amount: advanceAmount,
          orderNumber,
          callbackURL: `${origin}/api/payments/bkash/callback`,
        });
        await db.order.update({ where: { id: order.id }, data: { paymentTransactionId: paymentID } });
        return { ok: true, orderNumber, redirectUrl: bkashURL };
      } else {
        const { gatewayPageURL } = await initSslcommerzSession({
          amount: advanceAmount,
          orderNumber,
          customerName: data.shipping.fullName,
          customerEmail: data.email,
          customerPhone: data.phone,
          customerAddress: data.shipping.line1,
          successUrl: `${origin}/api/payments/sslcommerz/success`,
          failUrl: `${origin}/api/payments/sslcommerz/fail`,
          cancelUrl: `${origin}/api/payments/sslcommerz/cancel`,
        });
        return { ok: true, orderNumber, redirectUrl: gatewayPageURL };
      }
    } catch (e) {
      console.error("payment gateway session init failed", e);
      await cancelUnpaidGatewayOrder(order.id, data.paymentMethod as GatewayMethod);
      return { ok: false, error: "Payment couldn't be started right now. Please try again." };
    }
  }

  // The customer's confirmation email, and the brand's new-order/preorder email (with the
  // receipt). Best-effort: none of it can fail the order that was just placed.
  await notifyOrderPlaced(orderNumber);

  return { ok: true, orderNumber };
}
