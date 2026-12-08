"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import {
  setOrderStage,
  recordOrderAdvance,
  removeOrderAdvance,
  markBalanceCollected,
  refundOrder,
  cancelOrder,
  updateOrderNotes,
  resendOrderStageEmail,
} from "@/actions/admin-orders";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { METHOD_OPTIONS } from "@/components/admin/finance/ui";
import { attempt } from "@/lib/attempt";
import { formatTaka } from "@/lib/money";
import { looksLikeEmail } from "@/lib/message-templates";
import { ORDER_STAGES, STAGE_BY_KEY, advanceProblem, stageIndex, stageOfStatus, type StageKey } from "@/lib/order-stages";

type AskResult = { ok: boolean; error: string; email?: string };
type Ask = { title: string; text: string; label: string; run: () => Promise<AskResult>; done?: (r: AskResult) => void };

export type AdvanceInfo = {
  amount: number;
  method: string | null;
  note: string;
  /** Already formatted, e.g. "5 Dec 2026". */
  paidOn: string | null;
};

const METHOD_LABEL = Object.fromEntries(METHOD_OPTIONS) as Record<string, string>;

/** What to tell the admin about the email to the customer — in words, whatever became of it. */
function emailSentence(email: string | undefined, canEmail: boolean): string {
  switch (email) {
    case "SENT":
      return " The customer was emailed.";
    case "FAILED":
      return " The email to the customer could not be sent — see “Emails to the customer” below for why.";
    case "NOT_SENT":
      return " No email went out — that message is switched off, or the customer has no valid email address.";
    default:
      return canEmail ? " The customer was not emailed." : " No email went out — there is no email address on this order.";
  }
}

/** What to tell the admin after "Email the customer about this stage again". */
function resendSentence(email: string | undefined, title: string): string {
  switch (email) {
    case "SENT":
      return `The “${title}” email was sent again.`;
    case "FAILED":
      return `The “${title}” email could not be sent — see “Emails to the customer” below for why.`;
    default:
      return `The “${title}” email was not sent.`;
  }
}

const field = "border border-line-2 bg-ink px-2.5 py-1.5 text-sm outline-none focus:border-lime";
const smallLabel = "font-label mb-1 block text-[12px] tracking-[1px] text-muted";

/**
 * The controls on an order's page. An order is at one of four stages — Placed, Shipped, Out for
 * delivery, Paid — and any of them can be picked at any time, forwards or back; the customer is
 * emailed about the new stage unless that box is unticked. Below that: the advance a customer paid
 * before delivery, cancel / refund, and the team's internal notes.
 *
 * Every action answers with { ok, error }: when something can't be done (the order has already
 * moved on, a database hiccup…) the reason is shown right here in words — nothing fails silently.
 * Cancel, refund and removing an advance ask in a popup first.
 */
export function OrderActions({
  orderId,
  status,
  notes,
  source = "ONLINE",
  courier: courierOnOrder,
  trackingRef: refOnOrder,
  customerEmail,
  canEditEmails,
  total,
  advance,
  paymentLine,
  cashNotMarked,
}: {
  orderId: string;
  status: string;
  notes: string;
  /** A sale recorded by hand can be Shipped without a tracking reference; it is emailed too, but only if an address was typed in. */
  source?: "ONLINE" | "RECORDED";
  courier: string | null;
  trackingRef: string | null;
  customerEmail: string;
  /** Only admins can open Content CMS, where the emails are written. */
  canEditEmails: boolean;
  total: number;
  advance: AdvanceInfo | null;
  /** What the order's payment looks like right now, in words (paymentView(...).line). */
  paymentLine: string;
  /** Marked delivered under the old buttons, with its cash never marked received. */
  cashNotMarked: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [ask, setAsk] = useState<Ask | null>(null);

  const recorded = source === "RECORDED";
  // Without an email address (a recorded sale may have none) there is nobody to write to.
  const canEmail = looksLikeEmail(customerEmail);
  const current = stageOfStatus(status);

  // The stage being chosen, and what goes with it.
  const [selected, setSelected] = useState<StageKey | null>(null);
  const [courier, setCourier] = useState(courierOnOrder ?? "Pathao");
  const [ref, setRef] = useState(refOnOrder ?? "");
  const [emailCustomer, setEmailCustomer] = useState(true);

  // The advance form.
  const [advOpen, setAdvOpen] = useState(false);
  const [advAmount, setAdvAmount] = useState("");
  const [advMethod, setAdvMethod] = useState("CASH");
  const [advNote, setAdvNote] = useState("");
  const [advEmail, setAdvEmail] = useState(true);

  const [noteText, setNoteText] = useState(notes);

  function run<T extends { ok: boolean; error: string }>(action: () => Promise<T>, done?: (r: T) => void) {
    setError("");
    setNotice("");
    startTransition(async () => {
      const r = await attempt(action);
      setAsk(null);
      if (!r.ok) return setError(r.error);
      done?.(r);
    });
  }

  function pick(key: StageKey) {
    setError("");
    setNotice("");
    setSelected(key === current || key === selected ? null : key);
    setEmailCustomer(true);
  }

  const needsRef = selected === "SHIPPED" && !recorded;
  const wantsTracking = selected === "SHIPPED" || selected === "OUT_FOR_DELIVERY";
  const movingBack = current !== null && selected !== null && stageIndex(selected) < stageIndex(current);

  function confirmStage() {
    if (!selected) return;
    const target = selected;
    run(
      () => setOrderStage(orderId, target, { courier, trackingRef: ref, emailCustomer: canEmail && emailCustomer }),
      (r) => {
        setSelected(null);
        setNotice(`Moved to ${STAGE_BY_KEY[target].label}.${emailSentence(r.email, canEmail)}`);
      },
    );
  }

  function openAdvance() {
    setError("");
    setNotice("");
    setAdvAmount(advance ? String(advance.amount) : "");
    setAdvMethod(advance?.method ?? "CASH");
    setAdvNote(advance?.note ?? "");
    setAdvEmail(true);
    setAdvOpen(true);
  }

  const advAmountNumber = Number(advAmount);
  const advProblem = advAmount.trim() === "" ? "Enter how much the customer paid in advance." : advanceProblem(total, advAmountNumber);

  function saveAdvance() {
    if (advProblem) return setError(advProblem);
    run(
      () => recordOrderAdvance(orderId, { amount: advAmountNumber, method: advMethod, note: advNote, emailCustomer: canEmail && advEmail }),
      (r) => {
        setAdvOpen(false);
        setNotice(`Advance of ${formatTaka(advAmountNumber)} saved.${emailSentence(r.email, canEmail)}`);
      },
    );
  }

  return (
    <div>
      {current ? (
        <section aria-label="Order stage">
          <p className="font-label text-[12px] tracking-[1.2px] text-muted">ORDER STAGE</p>
          <div role="group" aria-label="Order stage" className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {ORDER_STAGES.map((s, i) => {
              const isCurrent = s.key === current;
              const isSelected = s.key === selected;
              const passed = i < stageIndex(current);
              const tone = isCurrent
                ? "border-lime bg-lime text-ink"
                : isSelected
                  ? "border-lime bg-lime/[0.12] text-lime"
                  : passed
                    ? "border-lime/40 text-paper hover:border-lime"
                    : "border-line-2 text-muted hover:border-lime hover:text-paper";
              return (
                <button
                  key={s.key}
                  type="button"
                  aria-pressed={isSelected || (selected === null && isCurrent)}
                  aria-current={isCurrent ? "step" : undefined}
                  disabled={pending}
                  onClick={() => pick(s.key)}
                  title={s.meaning}
                  className={`border px-3 py-2.5 text-left transition-colors disabled:opacity-60 ${tone}`}
                >
                  <span className="font-label block text-[10px] tracking-[1.2px] opacity-70">
                    {isCurrent ? "● NOW" : passed ? "✓ DONE" : isSelected ? "CHOSEN" : `STEP ${i + 1}`}
                  </span>
                  <span className="font-impact block text-[15px] leading-tight">{s.label}</span>
                </button>
              );
            })}
          </div>
          {selected === null && (
            <p className="mt-1.5 text-[12px] text-muted-2">
              Pick the stage this order is at — any of them, forwards or back.{canEmail ? " The customer is emailed about each change." : " There is no email address on this order, so nothing is emailed."}
              {canEmail && (
                <>
                  {" "}
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      setAsk({
                        title: "Email the customer again?",
                        text: `This sends the “${STAGE_BY_KEY[current].emailTitle}” email to ${customerEmail} now. Nothing about the order changes, and the team isn't emailed again.`,
                        label: "Yes, send it",
                        run: () => resendOrderStageEmail(orderId),
                        done: (r) => setNotice(resendSentence(r.email, STAGE_BY_KEY[current].emailTitle)),
                      })
                    }
                    className="text-cyan underline hover:text-paper disabled:opacity-50"
                  >
                    Email the customer about this stage again
                  </button>
                </>
              )}
            </p>
          )}

          {selected && (
            <div className="mt-3 border border-line bg-panel-2 p-3.5">
              <p className="text-sm">
                Move this order from <strong>{STAGE_BY_KEY[current].label}</strong> to <strong className="text-lime">{STAGE_BY_KEY[selected].label}</strong>.
              </p>
              <p className="mt-0.5 text-[12px] text-muted">{STAGE_BY_KEY[selected].meaning}</p>
              {movingBack && (
                <p className="mt-2 text-[12px] text-yellow">
                  This moves the order backwards
                  {current === "PAID" ? " — it stops counting as a sale in Finance (and goes back to unpaid) until it is Paid again" : ""}.
                </p>
              )}
              {selected === "PAID" && (
                <p className="mt-2 text-[12px] text-muted">
                  Marks the order delivered and paid in full, and counts the sale in Finance today. Right now: {paymentLine}.
                </p>
              )}

              {wantsTracking && (
                <div className="mt-3 flex flex-wrap items-end gap-2.5">
                  <div>
                    <label className={smallLabel} htmlFor="stage-courier">Courier</label>
                    <input id="stage-courier" value={courier} onChange={(e) => setCourier(e.target.value)} className={field} />
                  </div>
                  <div>
                    <label className={smallLabel} htmlFor="stage-ref">
                      Tracking ref{needsRef ? " (needed)" : " (optional)"}
                    </label>
                    <input id="stage-ref" value={ref} onChange={(e) => setRef(e.target.value)} className={field} />
                  </div>
                </div>
              )}

              {!canEmail && (
                <p className="mt-3 text-[12px] text-muted">
                  There is no email address on this order, so the customer can&apos;t be emailed about this.
                  {recorded ? " Add one under “Edit this sale” below if you want them to get updates." : ""}
                </p>
              )}
              {canEmail && (
                <div className="mt-3">
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" checked={emailCustomer} onChange={(e) => setEmailCustomer(e.target.checked)} className="mt-1 accent-lime" />
                    <span>
                      Email the customer about this update
                      <span className="block break-all text-[12px] text-muted">
                        to {customerEmail || "no email address on this order"} · sends the “{STAGE_BY_KEY[selected].emailTitle}” message
                      </span>
                    </span>
                  </label>
                  <p className="mt-1 pl-6 text-[12px] text-muted-2">
                    {canEditEmails ? (
                      <>
                        Wording, subject and on/off switch:{" "}
                        <Link href="/admin/content#order-emails" className="text-cyan hover:underline">
                          Content CMS → Order emails
                        </Link>
                        .
                      </>
                    ) : (
                      "An admin can change the wording under Content CMS → Order emails."
                    )}
                  </p>
                </div>
              )}

              <div className="mt-3.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={pending || (needsRef && !ref.trim())}
                  onClick={confirmStage}
                  className="btn-primary bg-lime px-3.5 py-2 font-impact text-sm text-ink disabled:opacity-50"
                >
                  {pending ? "Working…" : `Move to ${STAGE_BY_KEY[selected].label}`}
                </button>
                <button type="button" disabled={pending} onClick={() => setSelected(null)} className="border border-line-2 px-3.5 py-2 text-sm hover:border-lime disabled:opacity-50">
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>
      ) : (
        <p className="border border-line bg-panel-2 px-3.5 py-2.5 text-sm text-muted">
          This order has ended, so it is no longer moved between stages.
        </p>
      )}

      {current && (
        <section aria-label="Payment and advance" className="mt-4 border-t border-line pt-4">
          <p className="font-label text-[12px] tracking-[1.2px] text-muted">PAYMENT</p>
          <p className="mt-1 text-sm">{paymentLine}</p>

          {advance ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 border border-lime/40 bg-lime/[0.07] px-3.5 py-2 text-sm text-lime">
              <span>
                ✓ Advance paid {formatTaka(advance.amount)}
                {advance.paidOn ? ` on ${advance.paidOn}` : ""}
                {advance.method ? ` · ${METHOD_LABEL[advance.method] ?? advance.method}` : ""}
                {advance.note ? ` · ${advance.note}` : ""}
              </span>
              <button type="button" disabled={pending} onClick={openAdvance} className="text-[12px] text-muted underline hover:text-paper disabled:opacity-50">
                Change
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  setAsk({
                    title: "Remove this advance?",
                    text: `The ${formatTaka(advance.amount)} advance is taken off the order, and the whole total is due on delivery again. The customer isn't emailed.`,
                    label: "Yes, remove it",
                    run: () => removeOrderAdvance(orderId),
                  })
                }
                className="text-[12px] text-muted underline hover:text-error disabled:opacity-50"
              >
                Remove
              </button>
            </div>
          ) : (
            !advOpen && (
              <button type="button" disabled={pending} onClick={openAdvance} className="mt-2 border border-line-2 px-3.5 py-2 text-sm hover:border-lime disabled:opacity-50">
                Record advance
              </button>
            )
          )}

          {advOpen && (
            <div className="mt-3 border border-line bg-panel-2 p-3.5">
              <p className="text-sm">
                {advance ? "Change the advance" : "Record an advance"} <span className="text-muted">— order total {formatTaka(total)}</span>
              </p>
              <div className="mt-2.5 flex flex-wrap items-end gap-2.5">
                <div>
                  <label className={smallLabel} htmlFor="adv-amount">Amount paid (৳)</label>
                  <input
                    id="adv-amount"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={advAmount}
                    onChange={(e) => setAdvAmount(e.target.value)}
                    className={`${field} w-36`}
                  />
                </div>
                <div>
                  <label className={smallLabel} htmlFor="adv-method">Paid via</label>
                  <select id="adv-method" value={advMethod} onChange={(e) => setAdvMethod(e.target.value)} className={field}>
                    {METHOD_OPTIONS.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-[200px] flex-1">
                  <label className={smallLabel} htmlFor="adv-note">Note (optional) — e.g. the bKash transaction ID</label>
                  <input id="adv-note" value={advNote} maxLength={300} onChange={(e) => setAdvNote(e.target.value)} className={`${field} w-full`} />
                </div>
              </div>
              {advAmount.trim() !== "" && advProblem && <p className="mt-1.5 text-[12px] text-error">{advProblem}</p>}
              {!advProblem && <p className="mt-1.5 text-[12px] text-muted">Balance left to pay on delivery: {formatTaka(Math.max(total - advAmountNumber, 0))}</p>}
              {canEmail && (
                <label className="mt-2.5 flex items-start gap-2 text-sm">
                  <input type="checkbox" checked={advEmail} onChange={(e) => setAdvEmail(e.target.checked)} className="mt-1 accent-lime" />
                  <span>
                    Email the customer that we received it
                    <span className="block break-all text-[12px] text-muted">to {customerEmail || "no email address on this order"} · sends the “Advance received” message</span>
                  </span>
                </label>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={pending || Boolean(advProblem)}
                  onClick={saveAdvance}
                  className="btn-primary bg-lime px-3.5 py-2 font-impact text-sm text-ink disabled:opacity-50"
                >
                  {pending ? "Working…" : "Save advance"}
                </button>
                <button type="button" disabled={pending} onClick={() => setAdvOpen(false)} className="border border-line-2 px-3.5 py-2 text-sm hover:border-lime disabled:opacity-50">
                  Cancel
                </button>
              </div>
            </div>
          )}

          {cashNotMarked && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2.5 border border-yellow/40 bg-yellow/[0.07] px-3.5 py-2 text-sm text-yellow">
              <span>This order was marked delivered before there was a Paid stage — its cash was never marked as received.</span>
              <button
                type="button"
                disabled={pending}
                onClick={() => run(() => markBalanceCollected(orderId), () => setNotice("Cash marked as received."))}
                className="border border-yellow px-3 py-1 text-[13px] hover:bg-yellow/[0.08] disabled:opacity-50"
              >
                Mark cash received
              </button>
            </div>
          )}
        </section>
      )}

      {error && (
        <p role="alert" className="mt-3 border border-error/40 bg-error/[0.07] px-3 py-2 text-[13px] text-error">
          {error}
        </p>
      )}
      {notice && !error && (
        <p role="status" className="mt-3 border border-lime/40 bg-lime/[0.07] px-3 py-2 text-[13px] text-lime">
          {notice}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
        {current === "PLACED" && (
          <button
            disabled={pending}
            onClick={() =>
              setAsk({
                title: "Cancel this order?",
                text: recorded
                  ? "Its stock goes back on the shelf. It will show as Cancelled and stop counting in Total Sales."
                  : "Its stock goes back on the shelf and the customer is emailed the cancellation.",
                label: "Yes, cancel it",
                run: () => cancelOrder(orderId),
              })
            }
            className="border border-line-2 px-3.5 py-2 text-sm text-error hover:border-error disabled:opacity-50"
          >
            Cancel order
          </button>
        )}
        {status !== "REFUNDED" && status !== "CANCELLED" && (
          <button
            disabled={pending}
            onClick={() =>
              setAsk({
                title: "Refund this order?",
                text: "Its stock goes back on the shelf and it stops counting in Total Sales.",
                label: "Yes, refund it",
                run: () => refundOrder(orderId),
              })
            }
            className="border border-line-2 px-3.5 py-2 text-sm text-error hover:border-error disabled:opacity-50"
          >
            Refund
          </button>
        )}
      </div>

      <div className="mt-4">
        <label className="font-label mb-1.5 block text-[13px] tracking-[1.2px] text-muted">Internal notes</label>
        <textarea
          value={noteText}
          onChange={(e) => setNoteText(e.target.value)}
          rows={2}
          placeholder="Internal note…"
          className="w-full border border-line-2 bg-ink px-3 py-2 text-sm outline-none focus:border-lime"
        />
        <button
          disabled={pending}
          onClick={() => run(() => updateOrderNotes(orderId, noteText), () => setNotice("Note saved."))}
          className="mt-1.5 border border-line-2 px-3 py-1.5 text-[13px] hover:border-lime disabled:opacity-50"
        >
          Save note
        </button>
      </div>

      <ConfirmDialog
        open={ask != null}
        title={ask?.title ?? ""}
        confirmLabel={ask?.label ?? "Yes"}
        busyLabel="Working…"
        cancelLabel="No, go back"
        busy={pending}
        onCancel={() => setAsk(null)}
        onConfirm={() => ask && run(ask.run, ask.done)}
      >
        <p>{ask?.text}</p>
      </ConfirmDialog>
    </div>
  );
}
