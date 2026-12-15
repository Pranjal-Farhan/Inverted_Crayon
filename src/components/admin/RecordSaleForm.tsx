"use client";

import { useMemo, useState, useTransition } from "react";
import { saveRecordedSale, type SavedSale } from "@/actions/admin-sales";
import { formatTakaPrecise } from "@/lib/money";
import type { VariantOption } from "@/lib/variant-options";
import { ProductPicker } from "@/components/admin/finance/ProductPicker";
import { Field, METHOD_OPTIONS, btnGhost, btnPrimary, inputCls } from "@/components/admin/finance/ui";
import { attempt } from "@/lib/attempt";
import { DELIVERY_AREAS, heldKinds, lineKinds, newSalePayment, websiteDeliveryCharge, type DeliveryArea } from "@/lib/recorded-sale";
import { ORDER_STAGES, STAGE_BY_KEY, advanceProblem, stageEmailTitle, type StageKey } from "@/lib/order-stages";
import { looksLikeEmail } from "@/lib/message-templates";
import type { ShippingRates } from "@/lib/store-settings";

export type RecordedSaleInitial = {
  id: string;
  number: string;
  date: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  customerAddress: string;
  method: string;
  /** Shown read-only when editing — a sale's stage moves from its Orders page. */
  statusLabel: string;
  /** What has been paid on it, in words (paymentView(…).line) — shown read-only; the advance is changed from the Advance box on the order page. */
  paymentLine: string;
  discount: number;
  deliveryCharge: number;
  notes: string;
  /** `isPreorder`: the line was recorded as a preorder (it took no stock), and stays one while the quantity doesn't go up. */
  items: { variantId: string | null; label: string; qty: number; unitPrice: number; isPreorder: boolean }[];
};

type ItemState = { uid: number; variantId: string; qty: string; unitPrice: string };
let uidCounter = 1;
const blankItem = (): ItemState => ({ uid: uidCounter++, variantId: "", qty: "1", unitPrice: "" });

const round2 = (n: number) => Math.round(n * 100) / 100;
/** "Order placed" is the stage's name in the order's emails and the admin's words for a new order; the other three keep their stage names. */
const stageOptionLabel = (key: StageKey) => (key === "PLACED" ? "Order placed" : STAGE_BY_KEY[key].label);

/**
 * The "record a sale" form — one component for recording and for editing, used on the Sales page
 * and on a recorded sale's own order page. A sale recorded by hand is an order like one placed on the
 * website, so the form follows the online system:
 *
 *  - it starts at a stage — Order placed (the default, NOT paid: the money is due on delivery),
 *    Shipped, Out for delivery or Paid — and the stage's courier details go with it;
 *  - an advance can be recorded with it, and the form shows what is left to pay;
 *  - the delivery charge starts from what the website would charge for the area and the products
 *    (the store's rates, or a product's own charge) — and can be changed;
 *  - the customer can be emailed the order's confirmation with the receipt.
 *
 * Products are catalogue products only (so stock and buying cost are always known) and the box finds
 * them by ANY detail: name, SKU, size, colour, category, price… The server decides whether there is
 * enough stock and says so in words. A size that is sold out but open to preorder can be added too:
 * it is recorded as a preorder and takes no stock (src/lib/recorded-sale.ts is the one rule, shared
 * with the server).
 *
 * When editing, the stage and the advance are shown but not changed here — they move from the order's
 * own page, like any order's.
 */
export function RecordSaleForm({
  initial,
  variants,
  rates,
  today,
  onDone,
}: {
  initial?: RecordedSaleInitial;
  variants: VariantOption[];
  /** The store's delivery rates — only needed when recording a new sale (they fill in the delivery charge). */
  rates?: ShippingRates;
  today: string;
  /** Called after a successful save (with the order's id and what it turned out to be), so the parent can reset or close. */
  onDone: (orderId: string, saved?: SavedSale) => void;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [items, setItems] = useState<ItemState[]>(() =>
    initial && initial.items.length > 0
      ? initial.items.map((i) => ({ uid: uidCounter++, variantId: i.variantId ?? "", qty: String(i.qty), unitPrice: String(i.unitPrice) }))
      : [blankItem()],
  );
  const [discount, setDiscount] = useState(String(initial?.discount || ""));

  // Delivery: the area fills in the website's charge until the admin types a charge of their own.
  const [area, setArea] = useState<DeliveryArea>("INSIDE_DHAKA");
  const [deliveryTyped, setDeliveryTyped] = useState(Boolean(initial));
  const [delivery, setDelivery] = useState(String(initial?.deliveryCharge || ""));

  // Payment and stage (a new sale only — an existing sale's move from its order page).
  const [method, setMethod] = useState(initial?.method ?? "CASH");
  const [stage, setStage] = useState<StageKey>("PLACED");
  const [advance, setAdvance] = useState("");
  const [advanceVia, setAdvanceVia] = useState<string | null>(null); // null = the same way as the order is paid
  const [advanceNote, setAdvanceNote] = useState("");
  const [courier, setCourier] = useState("Pathao");
  const [trackingRef, setTrackingRef] = useState("");
  const [email, setEmail] = useState(initial?.customerEmail ?? "");
  const [emailOff, setEmailOff] = useState(false);

  const byId = useMemo(() => new Map(variants.map((v) => [v.id, v])), [variants]);
  const pickerOptions = useMemo(
    () =>
      variants.map((v) => ({
        id: v.id,
        label: v.label,
        sub: v.sub,
        search: v.search,
        // A sold-out size open to preorder can be sold as a preorder; only a sold-out size with preorder off is greyed out.
        hint: v.stock > 0 ? `${v.stock} in stock` : v.preorder ? "preorder" : "sold out",
        hintTone: v.stock <= 0 && v.preorder ? ("warn" as const) : undefined,
        dim: v.stock <= 0 && !v.preorder,
      })),
    [variants],
  );
  // How each size on this sale will be recorded — the same rule the server uses (src/lib/recorded-sale.ts).
  // (VariantOption.noPreorder is "sold out and preorder switched off", which is all lineKinds needs of the flag.)
  const stateById = useMemo(() => new Map(variants.map((v) => [v.id, { stockQty: v.stock, noPreorder: v.noPreorder }])), [variants]);
  // When editing: what the sale already took off the shelf and what it already holds as preorders (those stay as they are).
  const held = useMemo(() => heldKinds(initial?.items ?? []), [initial]);
  // A line whose product isn't in the catalogue any more (an old sale) keeps its text but can't be re-picked.
  const orphanLabels = useMemo(() => new Map((initial?.items ?? []).map((i, n) => [n, i.label])), [initial]);

  const kinds = useMemo(() => {
    const wanted = new Map<string, number>();
    for (const it of items) {
      const q = Number(it.qty) || 0;
      if (it.variantId && q > 0) wanted.set(it.variantId, (wanted.get(it.variantId) ?? 0) + q);
    }
    return lineKinds(wanted, stateById, held);
  }, [items, stateById, held]);

  // The delivery charge: what the website would charge for this area and these products, unless the admin typed one.
  const chosen = items.map((i) => byId.get(i.variantId)).filter((v): v is VariantOption => Boolean(v));
  const websiteCharge = !initial && rates ? websiteDeliveryCharge(area, chosen, rates) : null;
  const deliveryValue = deliveryTyped || websiteCharge === null ? delivery : String(websiteCharge);
  const areaLabel = DELIVERY_AREAS.find((a) => a.key === area)?.label ?? "";

  const subtotal = items.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.unitPrice) || 0), 0);
  const total = Math.max(0, subtotal - (Number(discount) || 0) + (Number(deliveryValue) || 0));

  // The advance, and what it leaves to pay — worked out by the same rules as the server (a new sale only).
  const advanceNumber = Number(advance) || 0;
  const advanceError = !initial && advanceNumber > 0 ? advanceProblem(round2(total), advanceNumber) : null;
  const preview = initial ? null : newSalePayment({ stage, total: round2(total), advance: advanceError ? 0 : advanceNumber, method });
  const stageHint = !preview
    ? ""
    : stage === "PAID"
      ? STAGE_BY_KEY.PAID.meaning
      : preview.paidInFull
        ? `${STAGE_BY_KEY[stage].meaning} Paid in full up front — it counts in Total Sales now.`
        : `${STAGE_BY_KEY[stage].meaning} Not paid yet — it counts in Total Sales once it is Paid.`;

  // Emailing the customer: needs an address; ticked by default once there is one.
  const canEmail = looksLikeEmail(email);
  const emailOn = canEmail && !emailOff;
  const wantsTracking = stage === "SHIPPED" || stage === "OUT_FOR_DELIVERY";
  // A sale with a preorder line sends "Preorder placed" where an ordinary one sends "Order placed" (the same rule the server applies).
  const hasPreorderLine = [...kinds.values()].includes("PREORDER");

  const patch = (uid: number, p: Partial<ItemState>) => setItems((list) => list.map((i) => (i.uid === uid ? { ...i, ...p } : i)));

  function pick(uid: number, variantId: string) {
    const v = byId.get(variantId);
    patch(uid, v ? { variantId, unitPrice: String(v.price) } : { variantId: "" });
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (items.some((i) => !i.variantId)) {
      setError("Choose a product for every line (search by name, SKU, size, colour…).");
      return;
    }
    if (advanceError) {
      setError(advanceError);
      return;
    }
    form.set("items", JSON.stringify(items.map((i) => ({ variantId: i.variantId, qty: i.qty, unitPrice: i.unitPrice || 0 }))));
    setError("");
    start(async () => {
      const r = await attempt(() => saveRecordedSale(null, form));
      if (!r.ok) return setError(r.error);
      onDone(r.orderId ?? "", r);
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {initial && <input type="hidden" name="id" value={initial.id} />}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 desktop:grid-cols-4">
        <Field label="ORDER DATE">
          <input type="date" name="date" required defaultValue={initial?.date ?? today} className={inputCls} />
        </Field>
        <Field label="CUSTOMER NAME">
          <input name="customerName" required maxLength={120} defaultValue={initial?.customerName} placeholder="Full name" className={inputCls} />
        </Field>
        <Field label="PHONE">
          <input name="customerPhone" maxLength={40} defaultValue={initial?.customerPhone} placeholder="01XXXXXXXXX" className={inputCls} />
        </Field>
        <Field label="EMAIL (OPTIONAL — ORDER UPDATES ARE EMAILED HERE)">
          <input name="customerEmail" type="email" maxLength={160} value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} />
        </Field>
        <Field label="ADDRESS (OPTIONAL)" className={initial ? "sm:col-span-2 desktop:col-span-4" : "sm:col-span-2 desktop:col-span-3"}>
          <input name="customerAddress" maxLength={300} defaultValue={initial?.customerAddress} placeholder="House, road, area, district" className={inputCls} />
        </Field>
        {!initial && (
          <Field label="DELIVERY TO" className="sm:col-span-2 desktop:col-span-1">
            <select
              name="deliveryArea"
              value={area}
              onChange={(e) => {
                setArea(e.target.value as DeliveryArea);
                setDeliveryTyped(false); // choosing the area asks for that area's charge
              }}
              className={inputCls}
            >
              {DELIVERY_AREAS.map((a) => (
                <option key={a.key} value={a.key}>
                  {a.label}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>

      <div>
        <div className="font-label mb-1 text-[12px] tracking-[1px] text-muted">PRODUCTS SOLD</div>
        <p className="mb-2 text-[12px] text-muted-2">
          A size that is sold out but open to preorder can be added too — it is recorded as a <span className="text-yellow">preorder</span> and takes no stock.
        </p>
        <div className="space-y-2.5">
          {items.map((it, idx) => {
            const v = byId.get(it.variantId);
            const qty = Number(it.qty) || 0;
            return (
              <div key={it.uid} className="border border-line bg-ink/40 p-3">
                <div className="grid grid-cols-2 gap-2.5 desktop:grid-cols-[minmax(0,3fr)_80px_130px_auto]">
                  <ProductPicker
                    className="col-span-2 desktop:col-span-1"
                    ariaLabel={`Product ${idx + 1}: search by name, SKU, size, colour, category or price`}
                    placeholder="Search by name, SKU, size, colour, category, price…"
                    options={pickerOptions}
                    value={it.variantId}
                    onChange={(id) => pick(it.uid, id)}
                  />
                  <input type="number" min={1} step={1} value={it.qty} onChange={(e) => patch(it.uid, { qty: e.target.value })} aria-label={`Product ${idx + 1} quantity`} placeholder="Qty" required className={inputCls} />
                  <input type="number" min={0} step="0.01" inputMode="decimal" value={it.unitPrice} onChange={(e) => patch(it.uid, { unitPrice: e.target.value })} aria-label={`Product ${idx + 1} price each`} placeholder="Price each ৳" required className={inputCls} />
                  <button type="button" disabled={items.length === 1} onClick={() => setItems((l) => l.filter((x) => x.uid !== it.uid))} className={btnGhost} aria-label={`Remove product ${idx + 1}`}>
                    Remove
                  </button>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted">
                  {v ? (
                    kinds.get(v.id) === "PREORDER" ? (
                      <span className="text-yellow">PREORDER — recorded as a preorder, so no stock is taken · {v.sku}</span>
                    ) : kinds.get(v.id) === "SOLD_OUT" ? (
                      <span className="text-error">Sold out, and preorder is switched off for this size, so it can&apos;t be sold · {v.sku}</span>
                    ) : (
                      <span className={qty > v.stock && !initial ? "text-error" : ""}>
                        {v.stock} in stock now{qty > v.stock && !initial ? ` — only ${v.stock} available, this line wants ${qty}` : ""} · {v.sku}
                      </span>
                    )
                  ) : orphanLabels.get(idx) ? (
                    <span className="text-error">{orphanLabels.get(idx)} is no longer in the catalogue — choose a product.</span>
                  ) : (
                    <span>Pick a product — its stock is taken off the shelf when the sale is saved (a sold-out size open to preorder takes none).</span>
                  )}
                  <span className="ml-auto text-paper">Line: {formatTakaPrecise(qty * (Number(it.unitPrice) || 0))}</span>
                </div>
              </div>
            );
          })}
        </div>
        <button type="button" onClick={() => setItems((l) => [...l, blankItem()])} className={`${btnGhost} mt-2.5`}>
          + Add another product
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 desktop:grid-cols-4">
        <Field label="DISCOUNT GIVEN (৳)">
          <input type="number" name="discount" min="0" step="0.01" inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" className={inputCls} />
        </Field>
        <div>
          <Field label="DELIVERY CHARGED (৳)">
            <input
              type="number"
              name="deliveryCharge"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={deliveryValue}
              onChange={(e) => {
                setDelivery(e.target.value);
                setDeliveryTyped(true);
              }}
              placeholder="0"
              className={inputCls}
            />
          </Field>
          {websiteCharge !== null && (
            <p className="mt-1 text-[12px] text-muted-2">
              {deliveryTyped && Number(delivery) !== websiteCharge ? (
                <>
                  The website charges {formatTakaPrecise(websiteCharge)} for this.{" "}
                  <button type="button" onClick={() => setDeliveryTyped(false)} className="text-cyan underline">
                    Use it
                  </button>
                </>
              ) : area === "NONE" ? (
                "Nothing to deliver — no charge."
              ) : (
                `The website's charge for ${areaLabel} — change it if this order is different.`
              )}
            </p>
          )}
        </div>
        <Field label="PAYMENT METHOD">
          <select name="method" value={method} onChange={(e) => setMethod(e.target.value)} className={inputCls}>
            {METHOD_OPTIONS.map(([v, l]) => (
              <option key={v} value={v}>
                {v === "CASH" ? "Cash (on delivery)" : l}
              </option>
            ))}
          </select>
        </Field>
        {initial ? (
          <Field label="ORDER STAGE">
            <div className="border border-line-2 bg-ink/40 px-2.5 py-2 text-sm text-muted" title="Change a sale's stage from its order page">
              {initial.statusLabel}
            </div>
          </Field>
        ) : (
          <Field label="ORDER STAGE">
            <select name="stage" value={stage} onChange={(e) => setStage(e.target.value as StageKey)} className={inputCls}>
              {ORDER_STAGES.map((s) => (
                <option key={s.key} value={s.key}>
                  {stageOptionLabel(s.key)}
                </option>
              ))}
            </select>
          </Field>
        )}
        {preview && <p className="text-[12px] text-muted sm:col-span-2 desktop:col-span-4">{stageHint}</p>}

        {wantsTracking && !initial && (
          <>
            <Field label="COURIER" className="sm:col-span-1 desktop:col-span-2">
              <input name="courier" maxLength={80} value={courier} onChange={(e) => setCourier(e.target.value)} className={inputCls} />
            </Field>
            <Field label="TRACKING REF (OPTIONAL)" className="sm:col-span-1 desktop:col-span-2">
              <input name="trackingRef" maxLength={120} value={trackingRef} onChange={(e) => setTrackingRef(e.target.value)} className={inputCls} />
            </Field>
          </>
        )}

        {initial ? (
          <p className="text-[12px] text-muted sm:col-span-2 desktop:col-span-4">
            Payment so far: <span className="text-paper">{initial.paymentLine}</span> — worked out again when you save. Change the stage or the advance from the boxes above on this page.
          </p>
        ) : (
          <fieldset className="border border-line bg-ink/40 p-3 sm:col-span-2 desktop:col-span-4">
            <legend className="font-label px-1 text-[12px] tracking-[1px] text-muted">ADVANCE PAID (OPTIONAL)</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 desktop:grid-cols-4">
              <div>
                <Field label="AMOUNT (৳)">
                  <input type="number" name="advance" min="0" step="0.01" inputMode="decimal" value={advance} onChange={(e) => setAdvance(e.target.value)} placeholder="0" className={inputCls} />
                </Field>
                <button type="button" onClick={() => setAdvance(total > 0 ? String(round2(total)) : "")} disabled={total <= 0} className="mt-1 text-[12px] text-cyan underline disabled:opacity-50">
                  Paid in full — {formatTakaPrecise(round2(total))}
                </button>
              </div>
              <Field label="PAID VIA">
                <select name="advanceMethod" value={advanceVia ?? method} onChange={(e) => setAdvanceVia(e.target.value)} className={inputCls}>
                  {METHOD_OPTIONS.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="REFERENCE (OPTIONAL — E.G. A BKASH TRANSACTION ID)" className="sm:col-span-2">
                <input name="advanceNote" maxLength={300} value={advanceNote} onChange={(e) => setAdvanceNote(e.target.value)} className={inputCls} />
              </Field>
            </div>
            {advanceError && (
              <p role="alert" className="mt-2 text-[12px] text-error">
                {advanceError}
              </p>
            )}
          </fieldset>
        )}

        <Field label="NOTES (OPTIONAL)" className="sm:col-span-2 desktop:col-span-4">
          <input name="notes" maxLength={500} defaultValue={initial?.notes} className={inputCls} />
        </Field>

        {!initial && (
          <label className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm sm:col-span-2 desktop:col-span-4">
            <input type="checkbox" name="emailCustomer" checked={emailOn} disabled={!canEmail} onChange={(e) => setEmailOff(!e.target.checked)} />
            <span>Email the customer the “{stageEmailTitle(stage, hasPreorderLine)}” message with the receipt</span>
            <span className="text-[12px] text-muted">{canEmail ? `(to ${email.trim()})` : "(type their email address above to send it)"}</span>
          </label>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3.5">
        <button type="submit" disabled={pending} className={btnPrimary}>
          {pending ? "Saving…" : initial ? "Save changes" : "Record sale"}
        </button>
        {initial && (
          <button type="button" onClick={() => onDone("")} className={btnGhost}>
            Cancel
          </button>
        )}
        <span className="ml-auto text-sm">
          Products {formatTakaPrecise(subtotal)}
          {Number(discount) > 0 && <> − discount {formatTakaPrecise(Number(discount))}</>}
          {Number(deliveryValue) > 0 && <> + delivery {formatTakaPrecise(Number(deliveryValue))}</>} = <span className="font-impact text-lg text-lime">{formatTakaPrecise(total)}</span>
        </span>
        {preview && (
          <p className="w-full text-right text-[13px] text-muted" data-testid="payment-preview">
            {preview.line}
          </p>
        )}
        {error && (
          <p role="alert" className="w-full text-[13px] text-error">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}
