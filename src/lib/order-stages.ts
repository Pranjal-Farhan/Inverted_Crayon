import type { $Enums } from "@/generated/prisma/client";
import { ADMIN_STATUS_LABEL } from "@/lib/order-status";
import { formatTaka } from "@/lib/money";

/**
 * The four stages an order goes through after it is placed, and what moving it between them means.
 * Pure functions only (no database, no server-only imports) so the admin screens, the customer
 * pages, the emails and the tests all read the same rules.
 *
 *   Placed  ->  Shipped  ->  Out for delivery  ->  Paid
 *
 * The admin can put an order at ANY of these at any time — forwards, or back to correct a mistake.
 * Under the hood a stage is just the order's stored status (OrderStatus), so Finance, returns,
 * coupons and stock keep working exactly as before:
 *
 *   Placed            PENDING            (older orders may still say PAID or PROCESSING — same stage)
 *   Shipped           SHIPPED
 *   Out for delivery  OUT_FOR_DELIVERY
 *   Paid              DELIVERED          the order is delivered and the money is in. This is the point
 *                                        a sale counts in Finance (src/lib/finance.ts), as "Delivered" always did.
 *
 * CANCELLED, REFUNDED and RETURNED are the endings that are not a sale. They are not stages: an
 * order that has ended there is not moved between stages any more.
 */

type OrderStatus = $Enums.OrderStatus;
type PaymentStatus = $Enums.PaymentStatus;
type PaymentMethod = $Enums.PaymentMethod;

export type StageKey = "PLACED" | "SHIPPED" | "OUT_FOR_DELIVERY" | "PAID";

export type StageDef = {
  key: StageKey;
  /** The status stored when an admin chooses this stage. */
  status: OrderStatus;
  /** Every stored status that reads as this stage. */
  statuses: readonly OrderStatus[];
  /** The stage's name, as the admin and the customer see it. */
  label: string;
  /** One line telling the admin what the stage means. */
  meaning: string;
  /** The name of the customer email that goes with the stage (Content CMS → Order emails). */
  emailTitle: string;
};

export const ORDER_STAGES: readonly StageDef[] = [
  {
    key: "PLACED",
    status: "PENDING",
    statuses: ["PENDING", "PAID", "PROCESSING"],
    label: ADMIN_STATUS_LABEL.PENDING,
    meaning: "The order is in and is being got ready.",
    emailTitle: "Order placed",
  },
  {
    key: "SHIPPED",
    status: "SHIPPED",
    statuses: ["SHIPPED"],
    label: ADMIN_STATUS_LABEL.SHIPPED,
    meaning: "It has been handed to the courier.",
    emailTitle: "Order shipped",
  },
  {
    key: "OUT_FOR_DELIVERY",
    status: "OUT_FOR_DELIVERY",
    statuses: ["OUT_FOR_DELIVERY"],
    label: ADMIN_STATUS_LABEL.OUT_FOR_DELIVERY,
    meaning: "The courier is bringing it to the customer.",
    emailTitle: "Order out for delivery",
  },
  {
    key: "PAID",
    status: "DELIVERED",
    statuses: ["DELIVERED"],
    label: ADMIN_STATUS_LABEL.DELIVERED,
    meaning: "Delivered, and the money is in. The sale now counts in Finance.",
    emailTitle: "Order paid",
  },
];

export const STAGE_BY_KEY = Object.fromEntries(ORDER_STAGES.map((s) => [s.key, s])) as Record<StageKey, StageDef>;

/**
 * The name of the customer email that goes with a stage. The first stage is "Order placed" — or, for an
 * order that includes a preorder item, "Preorder placed" (its own email, edited in Content CMS →
 * Preorder emails); every later stage is the same email for any order.
 */
export function stageEmailTitle(stage: StageKey, isPreorder: boolean): string {
  return stage === "PLACED" && isPreorder ? "Preorder placed" : STAGE_BY_KEY[stage].emailTitle;
}

/** The stage an order is at, or null when it has ended as cancelled, refunded or returned. */
export function stageOfStatus(status: string): StageKey | null {
  return ORDER_STAGES.find((s) => (s.statuses as readonly string[]).includes(status))?.key ?? null;
}

export const stageIndex = (key: StageKey): number => ORDER_STAGES.findIndex((s) => s.key === key);

/** Orders still moving through the stages (not cancelled, refunded or returned). */
export const isActiveStatus = (status: string): boolean => stageOfStatus(status) !== null;

/** Every stored status that is a stage — what "an order that can still be moved" means in a query. */
export const ACTIVE_STATUSES: readonly OrderStatus[] = ORDER_STAGES.flatMap((s) => s.statuses);

// ------------------------------------------------------------------------------ moving between stages

/** What the order looks like right now — the fields a stage move depends on. */
export type StageSnapshot = {
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  total: number;
  advanceAmount: number;
  deliveredAt: Date | null;
  cashCollectedAt: Date | null;
  balanceCollected: boolean;
};

/** The columns a stage move writes. `paymentStatus` is only present when the move changes it. */
export type StagePatch = {
  status: OrderStatus;
  deliveredAt?: Date | null;
  cashCollectedAt?: Date | null;
  balanceCollected?: boolean;
  paymentStatus?: PaymentStatus;
};

/** A cash-on-delivery order, or a sale recorded by hand (whose method is a placeholder COD) — the ones where "Paid" is the admin's call. */
const paidByAdmin = (o: { paymentMethod: PaymentMethod }) => o.paymentMethod === "COD";

/** Is everything the order costs covered by money already received (an advance equal to the total)? */
export const coveredByAdvance = (o: { total: number; advanceAmount: number }) => o.total > 0 && o.advanceAmount >= o.total;

/**
 * What changes in the database when an order is put at `target`. Rules:
 *
 *  - Paid: the order is stored as DELIVERED, the delivery day (what Finance counts the sale on) and
 *    the day the cash came in are stamped if they were not already, and the payment is marked paid.
 *  - Leaving Paid (back to any earlier stage): the delivery day and the cash-collected marks are
 *    cleared, and a cash-on-delivery order goes back to unpaid — unless an advance covers it all —
 *    so it stops counting as a sale until it is Paid again.
 *  - Any other move only changes the stage. In particular it never touches the payment of an order
 *    paid online, nor a cash mark an admin set by hand under the old buttons.
 *
 * The caller supplies `now` so the plan stays a pure function.
 */
export function planStageChange(order: StageSnapshot, target: StageKey, now: Date): StagePatch {
  if (target === "PAID") {
    return {
      status: "DELIVERED",
      deliveredAt: order.deliveredAt ?? now,
      cashCollectedAt: order.cashCollectedAt ?? now,
      balanceCollected: true,
      ...(order.paymentStatus === "PAID" ? {} : { paymentStatus: "PAID" as const }),
    };
  }

  const patch: StagePatch = { status: statusForEarlierStage(order, target) };
  if (order.status === "DELIVERED") {
    patch.deliveredAt = null;
    patch.cashCollectedAt = null;
    patch.balanceCollected = false;
    if (paidByAdmin(order)) {
      const stillPaid = coveredByAdvance(order);
      const next: PaymentStatus = stillPaid ? "PAID" : "PENDING";
      if (order.paymentStatus !== next) patch.paymentStatus = next;
    }
  }
  return patch;
}

function statusForEarlierStage(order: StageSnapshot, target: Exclude<StageKey, "PAID">): OrderStatus {
  if (target !== "PLACED") return STAGE_BY_KEY[target].status;
  // "Placed" keeps whichever Placed-looking status the order already has; an order that comes back to
  // it is PAID when the money was taken online, PENDING otherwise.
  if (STAGE_BY_KEY.PLACED.statuses.includes(order.status)) return order.status;
  return order.paymentMethod !== "COD" && order.paymentStatus === "PAID" ? "PAID" : "PENDING";
}

/** The plain-words line for the order's history: "Stage: Shipped → Out for delivery". */
export function stageChangeTitle(from: StageKey | null, to: StageKey): string {
  const toLabel = STAGE_BY_KEY[to].label;
  return from ? `Stage: ${STAGE_BY_KEY[from].label} → ${toLabel}` : `Stage set to ${toLabel}`;
}

// ------------------------------------------------------------------------------ what has been paid

const round2 = (n: number) => Math.round(n * 100) / 100;

export type PaymentInput = {
  status: string;
  paymentStatus: string;
  paymentMethod: string;
  /** For a sale recorded by hand: how it was paid (its paymentMethod is only a placeholder). */
  recordedMethod?: string | null;
  total: number;
  advanceAmount: number;
};

export type PaymentView = {
  total: number;
  /** The advance received (0 when none). */
  advance: number;
  hasAdvance: boolean;
  /** Everything has been paid: the order is Paid, or an advance/online payment covered it all. */
  paidInFull: boolean;
  /** What is still to be paid (0 once paid in full). */
  balanceDue: number;
  /** A short badge — "Advance paid ৳500" — or null when there is no advance. */
  chip: string | null;
  /** One line for pages: "Advance paid ৳500 · Balance due ৳1,950 on delivery". */
  line: string;
  /** A sentence for emails: "Advance paid: ৳500. Balance to pay on delivery: ৳1,950." */
  summary: string;
};

/** How much of an order has been paid, worked out from the order itself — one place, so every page and email agrees. */
export function paymentView(o: PaymentInput): PaymentView {
  const total = Math.max(round2(o.total), 0);
  const advance = Math.min(Math.max(round2(o.advanceAmount), 0), total);
  const ended = !isActiveStatus(o.status);
  const delivered = o.status === "DELIVERED";
  const paidInFull = !ended && (delivered || o.paymentStatus === "PAID" || (total > 0 && advance >= total));
  const balanceDue = paidInFull ? 0 : round2(total - advance);
  const hasAdvance = advance > 0;
  // "Cash on delivery" wording is for cash; a sale recorded as bKash, bank or card is simply "pending" until the money is in.
  const cod = o.paymentMethod === "COD" && (!o.recordedMethod || o.recordedMethod === "CASH");

  let line: string;
  let summary: string;
  if (ended) {
    line = hasAdvance ? `Advance paid ${formatTaka(advance)}` : "";
    summary = hasAdvance ? `Advance paid: ${formatTaka(advance)}.` : "";
  } else if (paidInFull && delivered) {
    const onDelivery = round2(total - advance);
    line = hasAdvance && onDelivery > 0 ? `Paid in full · ${formatTaka(advance)} advance + ${formatTaka(onDelivery)} on delivery` : "Paid in full";
    summary =
      hasAdvance && onDelivery > 0
        ? `Paid in full — ${formatTaka(advance)} advance and ${formatTaka(onDelivery)} on delivery.`
        : `Paid in full — ${formatTaka(total)}.`;
  } else if (paidInFull) {
    line = "Paid in full — nothing to pay on delivery";
    summary = "Paid in full — nothing to pay on delivery.";
  } else if (hasAdvance) {
    line = `Advance paid ${formatTaka(advance)} · Balance due ${formatTaka(balanceDue)} on delivery`;
    summary = `Advance paid: ${formatTaka(advance)}. Balance to pay on delivery: ${formatTaka(balanceDue)}.`;
  } else if (cod) {
    line = `Cash on delivery · ${formatTaka(total)} due on delivery`;
    summary = `Please pay ${formatTaka(total)} in cash on delivery.`;
  } else {
    line = `Payment pending · ${formatTaka(total)}`;
    summary = `Payment of ${formatTaka(total)} is still pending.`;
  }

  return {
    total,
    advance,
    hasAdvance,
    paidInFull,
    balanceDue,
    chip: hasAdvance ? (paidInFull && !delivered ? `Paid in advance ${formatTaka(advance)}` : `Advance paid ${formatTaka(advance)}`) : null,
    line,
    summary,
  };
}

/** The rows an advance writes: the amount, what is left, and the share of the total. */
export function advanceColumns(total: number, amount: number) {
  const advanceAmount = round2(amount);
  return {
    advanceAmount,
    balanceDue: Math.max(round2(total - advanceAmount), 0),
    advancePercent: total > 0 ? Math.round((advanceAmount / total) * 100) : null,
  };
}

/** The history line for an advance: "Advance of ৳500 recorded via bKash" — or, when one was already there, "Advance changed from ৳500 to ৳700 via bKash". */
export function advanceEventTitle(before: number, after: number, methodLabel: string | null): string {
  const how = methodLabel ? ` via ${methodLabel}` : "";
  return before > 0 ? `Advance changed from ${formatTaka(before)} to ${formatTaka(after)}${how}` : `Advance of ${formatTaka(after)} recorded${how}`;
}

/** Why an advance can't be recorded, in words — or null when it can. */
export function advanceProblem(total: number, amount: number): string | null {
  if (!Number.isFinite(amount) || amount <= 0) return "Enter how much the customer paid in advance.";
  if (Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) return "Use at most two decimals for the amount.";
  if (round2(amount) > round2(total)) return `The advance can't be more than the order total (${formatTaka(total)}).`;
  return null;
}
