"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteCouponPayout, recordCouponPayout, saveCouponCut } from "@/actions/admin-coupon-cut";
import { commissionFor } from "@/lib/coupon-cut";
import { formatTaka, formatTakaPrecise } from "@/lib/money";

type Method = "CASH" | "BKASH" | "BANK" | "CARD" | "OTHER";
const METHOD_LABEL: Record<Method, string> = { CASH: "Cash", BKASH: "bKash", BANK: "Bank transfer", CARD: "Card", OTHER: "Other" };

export type CutPayout = { id: string; amount: number; day: string; method: string; note: string | null; recordedBy: string };

type Props = {
  discountId: string;
  code: string;
  influencerName: string;
  influencerContact: string;
  commissionType: "PERCENT" | "FIXED" | null;
  commissionValue: number;
  cutLabel: string | null;
  /** Every order that has ever used the coupon (counted or not) — what "apply to existing orders" would touch. */
  orderCount: number;
  totals: { cutEarned: number; cutWaiting: number; cutLeftOut: number; paid: number; due: number };
  payouts: CutPayout[];
  /** Today in Dhaka, "2026-12-04". */
  today: string;
};

const inputClass = "w-full border border-line-2 bg-ink px-2.5 py-2 text-sm outline-none focus:border-lime";

const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * The influencer behind a coupon: the cut they were promised, what has been earned and paid, and a way to
 * record payments so that what is owed goes back to zero and starts building up again with new orders.
 * Money owed to a person — only rendered for accounts that can open Finance (and enforced again in the actions).
 */
export function CouponCutPanel(props: Props) {
  const { totals } = props;
  const owed = totals.due > 0.004;
  const ahead = totals.due < -0.004;

  return (
    <section className="mt-6 border border-line bg-panel">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-3">
        <h3 className="font-label text-[14px] tracking-[1.2px] text-muted">INFLUENCER &amp; CUT</h3>
        <span className="text-[12px] text-muted-2">Only admins see this part.</span>
      </div>

      <div className="grid grid-cols-2 gap-px bg-line desktop:grid-cols-4">
        <Figure label="CUT EARNED" note="on counted orders">
          {formatTakaPrecise(totals.cutEarned)}
        </Figure>
        <Figure label="WAITING" note="added once those orders are delivered">
          <span className="text-yellow">{formatTakaPrecise(totals.cutWaiting)}</span>
        </Figure>
        <Figure label="PAID SO FAR" note={`${props.payouts.length} ${props.payouts.length === 1 ? "payment" : "payments"}`}>
          {formatTakaPrecise(totals.paid)}
        </Figure>
        <Figure label={ahead ? "PAID AHEAD" : "DUE NOW"} note={ahead ? "will be used up by new orders" : owed ? "still to pay" : "nothing owed"}>
          <span className={owed ? "text-lime" : ahead ? "text-cyan" : "text-muted"}>{formatTakaPrecise(Math.abs(totals.due))}</span>
        </Figure>
      </div>

      <div className="grid grid-cols-1 gap-px bg-line desktop:grid-cols-2">
        <div className="min-w-0 bg-panel p-4">
          <CutForm {...props} />
        </div>
        <div className="min-w-0 bg-panel p-4">
          <PayoutForm key={`${totals.due}-${props.payouts.length}`} {...props} />
        </div>
      </div>

      <PayoutHistory payouts={props.payouts} />
    </section>
  );
}

function Figure({ label, note, children }: { label: string; note: string; children: React.ReactNode }) {
  return (
    <div className="bg-panel px-4 py-3">
      <div className="font-label text-[11px] tracking-[1.2px] text-muted-2">{label}</div>
      <div className="mt-1 text-lg font-medium">{children}</div>
      <small className="mt-0.5 block text-[12px] font-normal text-muted-2">{note}</small>
    </div>
  );
}

function CutForm(p: Props) {
  const router = useRouter();
  const [name, setName] = useState(p.influencerName);
  const [contact, setContact] = useState(p.influencerContact);
  const [type, setType] = useState<"NONE" | "PERCENT" | "FIXED">(p.commissionType ?? "NONE");
  const [value, setValue] = useState(p.commissionType ? String(p.commissionValue) : "");
  // Setting a cut for the first time on a coupon that already has orders: those orders are the ones the
  // owner is due a cut on, so it is ticked by default. Changing an existing rate leaves history alone.
  const [applyToExisting, setApplyToExisting] = useState(p.commissionType === null && p.orderCount > 0);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const numeric = Number(value);
  const sample = type !== "NONE" && numeric > 0 ? commissionFor({ type, value: numeric }, { subtotal: 2000, discount: 0 }) : null;

  function save() {
    setMessage(null);
    startTransition(async () => {
      const res = await saveCouponCut({
        discountId: p.discountId,
        influencerName: name,
        influencerContact: contact,
        type,
        value: type === "NONE" || value.trim() === "" || Number.isNaN(numeric) ? 0 : numeric,
        applyToExisting,
      });
      setMessage(res.ok ? { ok: true, text: res.message ?? "Saved." } : { ok: false, text: res.error });
      if (res.ok) router.refresh();
    });
  }

  return (
    <div>
      <h4 className="font-impact mb-3 text-[15px] uppercase tracking-[0.5px]">Who it belongs to &amp; their promised cut</h4>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Labeled label="Influencer / owner">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rafi Ahmed" className={inputClass} />
        </Labeled>
        <Labeled label="Contact (optional)">
          <input value={contact} onChange={(e) => setContact(e.target.value)} placeholder="Phone, bKash number or @handle" className={inputClass} />
        </Labeled>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Labeled label="Their cut">
          <select value={type} onChange={(e) => setType(e.target.value as "NONE" | "PERCENT" | "FIXED")} className={inputClass}>
            <option value="NONE">No cut</option>
            <option value="PERCENT">A percentage of the order</option>
            <option value="FIXED">A fixed amount per order</option>
          </select>
        </Labeled>
        {type !== "NONE" && (
          <Labeled label={type === "PERCENT" ? "Percentage" : "Amount per order"}>
            <div className="flex">
              <input type="number" min={0} step="any" value={value} onChange={(e) => setValue(e.target.value)} className={`${inputClass} min-w-0`} />
              <span className="grid w-12 shrink-0 place-items-center border border-l-0 border-line-2 bg-panel-2 text-sm text-muted">{type === "PERCENT" ? "%" : "tk"}</span>
            </div>
          </Labeled>
        )}
      </div>
      <p className="mt-2 text-[12px] text-muted-2">
        {type === "PERCENT"
          ? "Taken on what the customer pays for the items — the products after the coupon is taken off, delivery not included."
          : type === "FIXED"
            ? "The same amount for every order that uses this code."
            : "Leave it as “No cut” if this code isn't an influencer's."}
        {sample != null && <span className="text-muted"> Example: a {formatTaka(2000)} order earns {formatTakaPrecise(sample)}.</span>}
      </p>

      {p.orderCount > 0 && (
        <label className="mt-3 flex items-start gap-2 text-[13px]">
          <input type="checkbox" checked={applyToExisting} onChange={(e) => setApplyToExisting(e.target.checked)} className="mt-0.5 accent-lime" />
          <span>
            Also work it out for the {p.orderCount} {p.orderCount === 1 ? "order" : "orders"} already placed with {p.code}
            <span className="block text-muted-2">Otherwise the new rate only applies to orders from now on; the cut already recorded on past orders stays as it is.</span>
          </span>
        </label>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button onClick={save} disabled={pending} className="btn-primary bg-lime px-4 py-2 font-impact text-sm text-ink disabled:opacity-50">
          {pending ? "Saving…" : "Save"}
        </button>
        {message && <span className={`text-[13px] ${message.ok ? "text-lime" : "text-error"}`}>{message.text}</span>}
      </div>
    </div>
  );
}

function PayoutForm(p: Props) {
  const router = useRouter();
  const due = p.totals.due;
  const [amount, setAmount] = useState(due > 0.004 ? due.toFixed(2).replace(/\.00$/, "") : "");
  const [day, setDay] = useState(p.today);
  const [method, setMethod] = useState<Method>("BKASH");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const who = p.influencerName || "the influencer";

  function record(value: number) {
    setMessage(null);
    if (!(value > 0)) {
      setMessage({ ok: false, text: "Enter how much you paid." });
      return;
    }
    if (value > due + 0.004 && !window.confirm(`That's more than the ${formatTakaPrecise(Math.max(due, 0))} currently owed. Record ${formatTakaPrecise(value)} anyway? The extra will count against ${who}'s future cuts.`)) return;
    startTransition(async () => {
      const res = await recordCouponPayout({ discountId: p.discountId, amount: value, day, method, note });
      if (!res.ok) {
        setMessage({ ok: false, text: res.error });
        return;
      }
      setMessage({ ok: true, text: "Payment recorded." });
      router.refresh();
    });
  }

  return (
    <div>
      <h4 className="font-impact mb-3 text-[15px] uppercase tracking-[0.5px]">Record a payment to {who}</h4>
      <p className="mb-3 text-[13px] text-muted-2">
        Enter what you paid and the amount owed drops by that much. Pay it all and it goes back to {formatTaka(0)}; new orders then start adding to it again.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Labeled label="Amount paid">
          <div className="flex">
            <input type="number" min={0} step="any" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" className={`${inputClass} min-w-0`} />
            <span className="grid w-12 shrink-0 place-items-center border border-l-0 border-line-2 bg-panel-2 text-sm text-muted">tk</span>
          </div>
        </Labeled>
        <Labeled label="Date paid">
          <input type="date" value={day} max={p.today} onChange={(e) => setDay(e.target.value)} className={inputClass} />
        </Labeled>
        <Labeled label="How">
          <select value={method} onChange={(e) => setMethod(e.target.value as Method)} className={inputClass}>
            {(Object.keys(METHOD_LABEL) as Method[]).map((m) => (
              <option key={m} value={m}>
                {METHOD_LABEL[m]}
              </option>
            ))}
          </select>
        </Labeled>
        <Labeled label="Note (optional)">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. bKash TrxID, month paid for" className={inputClass} maxLength={200} />
        </Labeled>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        <button onClick={() => record(Number(amount))} disabled={pending} className="btn-primary bg-lime px-4 py-2 font-impact text-sm text-ink disabled:opacity-50">
          {pending ? "Saving…" : "Record payment"}
        </button>
        {due > 0.004 && (
          <button
            onClick={() => {
              setAmount(String(due));
              if (window.confirm(`Record a payment of ${formatTakaPrecise(due)} to ${who}? That brings what's owed to ${formatTaka(0)}.`)) record(due);
            }}
            disabled={pending}
            className="border border-line-2 px-3.5 py-2 text-sm hover:border-lime disabled:opacity-50"
          >
            Paid it all ({formatTakaPrecise(due)})
          </button>
        )}
        {message && <span className={`text-[13px] ${message.ok ? "text-lime" : "text-error"}`}>{message.text}</span>}
      </div>
    </div>
  );
}

function PayoutHistory({ payouts }: { payouts: CutPayout[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function remove(p: CutPayout) {
    if (!window.confirm(`Remove the ${formatTakaPrecise(p.amount)} payment from ${dayLabel(p.day)}? What's owed goes back up by that amount.`)) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteCouponPayout(p.id);
      if (!res.ok) setError(res.error);
      else router.refresh();
    });
  }

  return (
    <div className="border-t border-line px-4 py-3">
      <h4 className="font-label mb-2 text-[12px] tracking-[1.2px] text-muted-2">PAYMENTS MADE</h4>
      {payouts.length === 0 ? (
        <p className="text-sm text-muted-2">No payments recorded yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-line-2 text-left text-muted">
                {["Date", "Amount", "How", "Note", "Recorded by", ""].map((h, i) => (
                  <th key={i} className="font-label pb-2 pr-4 text-[12px] font-normal tracking-[0.8px]">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {payouts.map((p) => (
                <tr key={p.id} className="border-b border-line">
                  <td className="whitespace-nowrap py-2 pr-4 text-muted">{dayLabel(p.day)}</td>
                  <td className="whitespace-nowrap py-2 pr-4 text-lime">{formatTakaPrecise(p.amount)}</td>
                  <td className="whitespace-nowrap py-2 pr-4">{METHOD_LABEL[p.method as Method] ?? p.method}</td>
                  <td className="py-2 pr-4 text-muted">{p.note ?? "—"}</td>
                  <td className="whitespace-nowrap py-2 pr-4 text-muted">{p.recordedBy}</td>
                  <td className="py-2 text-right">
                    <button onClick={() => remove(p)} disabled={pending} className="text-[12px] text-muted hover:text-error disabled:opacity-50">
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <p className="mt-2 text-[13px] text-error">{error}</p>}
    </div>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="font-label mb-1 block text-[12px] tracking-[1.2px] text-muted">{label.toUpperCase()}</span>
      {children}
    </label>
  );
}
