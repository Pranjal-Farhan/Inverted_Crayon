"use client";

import Image from "next/image";
import { useRef, useState, useTransition } from "react";
import { resetReceipt, saveReceipt } from "@/actions/admin-content";
import { ReceiptSheet } from "@/components/admin/ReceiptSheet";
import {
  DEFAULT_RECEIPT_SETTINGS,
  RECEIPT_LABELS,
  RECEIPT_LIMITS,
  RECEIPT_PLACEHOLDERS,
  STORE_DETAIL_LIMITS,
  type ReceiptLogo,
  type ReceiptSettings,
} from "@/lib/receipt-settings";
import { sampleReceiptData, type SampleKind } from "@/lib/receipt-view";
import type { StoreInfo } from "@/lib/store-info-defaults";

type TextField = "title" | "thanks" | "questions" | "note" | "preorderNote";

const INPUT = "w-full border border-line-2 bg-ink px-2.5 py-1.5 text-sm";
const LABEL = "font-label mb-1 block text-[12px] tracking-[1px] text-muted";

const SAMPLES: [SampleKind, string][] = [
  ["advance", "Advance received"],
  ["paid", "Paid in full"],
  ["preorder", "Preorder"],
];

const LOGO_CHOICES: { value: ReceiptLogo; label: string }[] = [
  { value: "default", label: "The crayon monogram" },
  { value: "brand", label: "My uploaded logo" },
  { value: "none", label: "No logo" },
];

/**
 * Content CMS → Receipt. Edits what every receipt says (the printable page, the PDF attached to emails and the text
 * receipt inside them): the title, thank-you and questions lines, an optional note, the labels of the table and the
 * totals, which logo shows, and the store's details at the top. The preview is the real receipt component fed a
 * made-up order, so it always matches what prints.
 */
export function ReceiptEditor({
  initial,
  store: initialStore,
  brandLogoUrl,
  uploadingLogo,
  onUploadLogo,
  onRemoveLogo,
}: {
  initial: ReceiptSettings;
  store: StoreInfo;
  /** The logo uploaded under Brand identity, if any. */
  brandLogoUrl: string | null;
  uploadingLogo: boolean;
  onUploadLogo: (file: File) => void;
  onRemoveLogo: () => void;
}) {
  const [settings, setSettings] = useState<ReceiptSettings>(initial);
  const [store, setStore] = useState<StoreInfo>(initialStore);
  const [savedSnapshot, setSavedSnapshot] = useState(() => JSON.stringify({ settings: initial, store: initialStore }));
  const [sample, setSample] = useState<SampleKind>("advance");
  const [focused, setFocused] = useState<TextField>("questions");
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const logoInput = useRef<HTMLInputElement>(null);

  const dirty = JSON.stringify({ settings, store }) !== savedSnapshot;
  const isOriginal = JSON.stringify(settings) === JSON.stringify(DEFAULT_RECEIPT_SETTINGS);

  function setText(field: TextField, value: string) {
    setMessage(null);
    setSettings((s) => ({ ...s, [field]: value }));
  }
  function addPlaceholder(name: string) {
    setText(focused, `${settings[focused]}${settings[focused] && !settings[focused].endsWith(" ") && !settings[focused].endsWith("\n") ? " " : ""}{${name}}`);
  }

  function save() {
    setMessage(null);
    startTransition(async () => {
      const res = await saveReceipt({ settings, store });
      if (res.ok) {
        setSavedSnapshot(JSON.stringify({ settings, store }));
        setMessage({ kind: "ok", text: "Saved ✓ — receipts use this from now on." });
      } else {
        setMessage({ kind: "error", text: res.error });
      }
    });
  }

  function reset() {
    setConfirmReset(false);
    setMessage(null);
    startTransition(async () => {
      const res = await resetReceipt();
      if (res.ok) {
        setSettings(DEFAULT_RECEIPT_SETTINGS);
        setSavedSnapshot(JSON.stringify({ settings: DEFAULT_RECEIPT_SETTINGS, store }));
        setMessage({ kind: "ok", text: "Back to the original wording ✓" });
      } else {
        setMessage({ kind: "error", text: res.error });
      }
    });
  }

  const previewLogo = settings.logo === "brand" ? brandLogoUrl : null;

  return (
    <div className="grid grid-cols-1 gap-5 desktop:grid-cols-[minmax(0,1fr)_minmax(0,560px)]">
      {/* ---- the form */}
      <div className="min-w-0">
        <fieldset className="mb-5">
          <legend className="font-impact mb-1 text-[14px] uppercase tracking-[0.5px]">At the top</legend>
          <p className="mb-2.5 text-[12px] text-muted-2">
            The store&apos;s own details — the same ones as Settings → Store, so changing them here changes them there, on
            the contact page and in the emails too.
          </p>
          <div className="grid grid-cols-1 gap-2.5 desktop:grid-cols-2">
            {(
              [
                ["name", "Store name", STORE_DETAIL_LIMITS.name],
                ["email", "Email", STORE_DETAIL_LIMITS.email],
                ["phone", "Phone", STORE_DETAIL_LIMITS.phone],
                ["address", "Address", STORE_DETAIL_LIMITS.address],
              ] as const
            ).map(([key, label, max]) => (
              <div key={key}>
                <label htmlFor={`receipt-store-${key}`} className={LABEL}>
                  {label}
                </label>
                <input
                  id={`receipt-store-${key}`}
                  value={store[key]}
                  maxLength={max}
                  onChange={(e) => {
                    setMessage(null);
                    setStore((s) => ({ ...s, [key]: e.target.value }));
                  }}
                  className={INPUT}
                />
              </div>
            ))}
          </div>

          <div className="mt-3.5">
            <span className={LABEL}>Logo</span>
            <div role="radiogroup" aria-label="Receipt logo" className="flex flex-wrap gap-x-5 gap-y-1.5">
              {LOGO_CHOICES.map(({ value, label }) => {
                const unavailable = value === "brand" && !brandLogoUrl;
                return (
                  <label key={value} className={`flex items-center gap-2 text-[13px] ${unavailable ? "opacity-50" : ""}`}>
                    <input
                      type="radio"
                      name="receipt-logo"
                      value={value}
                      checked={settings.logo === value}
                      disabled={unavailable}
                      onChange={() => {
                        setMessage(null);
                        setSettings((s) => ({ ...s, logo: value }));
                      }}
                    />
                    {label}
                  </label>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              {brandLogoUrl ? (
                <Image src={brandLogoUrl} alt="Your uploaded logo" width={48} height={48} className="h-12 w-12 border border-line-2 bg-panel-2 object-contain" />
              ) : (
                <span className="text-[12px] text-muted-2">No logo uploaded yet.</span>
              )}
              <input
                ref={logoInput}
                type="file"
                accept="image/*"
                className="hidden"
                aria-label="Upload a logo for the receipt"
                onChange={(e) => {
                  if (e.target.files?.[0]) onUploadLogo(e.target.files[0]);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => logoInput.current?.click()}
                disabled={uploadingLogo}
                className="border border-line-2 px-3 py-1.5 text-[13px] hover:border-lime disabled:opacity-50"
              >
                {uploadingLogo ? "Uploading…" : brandLogoUrl ? "Replace logo" : "Upload logo"}
              </button>
              {brandLogoUrl && (
                <button type="button" onClick={onRemoveLogo} className="text-[13px] text-error hover:underline">
                  Remove
                </button>
              )}
            </div>
            <p className="mt-1 text-[12px] text-muted-2">
              The uploaded logo is the one under Brand identity (it is also the site&apos;s header and footer logo).
            </p>
          </div>
        </fieldset>

        <fieldset className="mb-5">
          <legend className="font-impact mb-1 text-[14px] uppercase tracking-[0.5px]">Wording</legend>
          <p className="mb-2.5 text-[12px] text-muted-2">
            Leave the thank-you, questions, note or preorder line empty to leave it off the receipt. Tap a placeholder to
            drop it into the line you are editing — it is filled in on each receipt:
          </p>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {RECEIPT_PLACEHOLDERS.map((p) => (
              <button
                key={p.name}
                type="button"
                title={p.hint}
                onClick={() => addPlaceholder(p.name)}
                className="border border-line-2 px-2 py-0.5 font-mono text-[12px] text-cyan hover:border-cyan"
              >
                {`{${p.name}}`}
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-2.5">
            <div>
              <label htmlFor="receipt-title" className={LABEL}>
                Title
              </label>
              <input
                id="receipt-title"
                value={settings.title}
                maxLength={RECEIPT_LIMITS.title}
                onFocus={() => setFocused("title")}
                onChange={(e) => setText("title", e.target.value)}
                className={INPUT}
              />
            </div>
            <div>
              <label htmlFor="receipt-thanks" className={LABEL}>
                Thank-you line
              </label>
              <input
                id="receipt-thanks"
                value={settings.thanks}
                maxLength={RECEIPT_LIMITS.thanks}
                onFocus={() => setFocused("thanks")}
                onChange={(e) => setText("thanks", e.target.value)}
                className={INPUT}
              />
            </div>
            <div>
              <label htmlFor="receipt-questions" className={LABEL}>
                “Questions about this order?” line
              </label>
              <input
                id="receipt-questions"
                value={settings.questions}
                maxLength={RECEIPT_LIMITS.questions}
                onFocus={() => setFocused("questions")}
                onChange={(e) => setText("questions", e.target.value)}
                className={INPUT}
              />
            </div>
            <div>
              <label htmlFor="receipt-note" className={LABEL}>
                Extra note (a return or exchange policy, for example)
              </label>
              <textarea
                id="receipt-note"
                value={settings.note}
                maxLength={RECEIPT_LIMITS.note}
                rows={4}
                onFocus={() => setFocused("note")}
                onChange={(e) => setText("note", e.target.value)}
                className={INPUT}
                placeholder="e.g. Exchanges within 7 days of delivery, unworn and with the tag on."
              />
              <p className="mt-1 text-[12px] text-muted-2">
                {settings.note.length}/{RECEIPT_LIMITS.note} · at most {RECEIPT_LIMITS.noteLines} lines. Printed under the totals on the
                receipt and the PDF, and added to the end of the text receipt in the team&apos;s emails.
              </p>
            </div>
            <div>
              <label htmlFor="receipt-preorder-note" className={LABEL}>
                Preorder note (on a receipt with a preorder item)
              </label>
              <input
                id="receipt-preorder-note"
                value={settings.preorderNote}
                maxLength={RECEIPT_LIMITS.preorderNote}
                onFocus={() => setFocused("preorderNote")}
                onChange={(e) => setText("preorderNote", e.target.value)}
                className={INPUT}
              />
            </div>
          </div>
          <p className="mt-2 text-[12px] text-muted-2">
            The thank-you and questions lines are on the printed receipt and the PDF. The text receipt that the team&apos;s emails
            carry (new order, cancellation and return requests) has its own greeting around it, so it takes the title, labels,
            preorder note and extra note.
          </p>
        </fieldset>

        <fieldset className="mb-4">
          <legend className="font-impact mb-1 text-[14px] uppercase tracking-[0.5px]">Labels</legend>
          <p className="mb-2.5 text-[12px] text-muted-2">
            The words beside the details and in the table. Each one needs a word or two (at most {RECEIPT_LIMITS.label} characters).
          </p>
          <div className="grid grid-cols-1 gap-x-3 gap-y-2.5 desktop:grid-cols-2">
            {RECEIPT_LABELS.map(({ key, label, hint }) => (
              <div key={key}>
                <label htmlFor={`receipt-label-${key}`} className={LABEL}>
                  {label} <span className="normal-case tracking-normal text-muted-2">— {hint}</span>
                </label>
                <input
                  id={`receipt-label-${key}`}
                  value={settings.labels[key]}
                  maxLength={RECEIPT_LIMITS.label}
                  onChange={(e) => {
                    setMessage(null);
                    setSettings((s) => ({ ...s, labels: { ...s.labels, [key]: e.target.value } }));
                  }}
                  className={INPUT}
                />
              </div>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={save}
            disabled={pending}
            className="btn-primary bg-lime px-4 py-2 font-impact text-sm text-ink disabled:opacity-50"
          >
            {pending ? "Saving…" : "Save receipt"}
          </button>
          {!confirmReset ? (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              disabled={pending || (isOriginal && !dirty)}
              className="border border-line-2 px-3 py-2 text-[13px] hover:border-lime disabled:opacity-40"
            >
              Back to the original wording
            </button>
          ) : (
            <span className="flex items-center gap-2 text-[13px]">
              Put the wording, labels and logo choice back?
              <button type="button" onClick={reset} className="border border-error px-2.5 py-1 text-error hover:bg-error/10">
                Yes, put them back
              </button>
              <button type="button" onClick={() => setConfirmReset(false)} className="text-muted hover:underline">
                Cancel
              </button>
            </span>
          )}
          {dirty && !message && <span className="text-[12px] text-muted-2">Unsaved changes</span>}
          {message && (
            <span role={message.kind === "error" ? "alert" : "status"} className={`text-[13px] ${message.kind === "error" ? "text-error" : "text-lime"}`}>
              {message.text}
            </span>
          )}
        </div>
      </div>

      {/* ---- the preview */}
      <div className="min-w-0 desktop:sticky desktop:top-4 desktop:self-start">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="font-label tracking-[1px] text-[12px] text-muted">PREVIEW</span>
          {SAMPLES.map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              onClick={() => setSample(kind)}
              aria-pressed={sample === kind}
              className={`border px-2.5 py-0.5 text-[12px] ${sample === kind ? "border-lime text-lime" : "border-line-2 text-muted hover:border-lime"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="max-h-[80vh] overflow-auto border border-line bg-panel-2 p-3" data-testid="receipt-preview">
          <ReceiptSheet preview data={sampleReceiptData(store, settings, previewLogo, sample)} />
        </div>
        <p className="mt-1.5 text-[12px] text-muted-2">A made-up order — the preview follows what you type, before you save.</p>
      </div>
    </div>
  );
}
