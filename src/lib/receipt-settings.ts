/**
 * What can be edited on an order receipt (Content CMS → Receipt): the wording, the labels of the table
 * and totals, and which logo sits at the top. Client-safe — the editor, the printable page, the PDF and the
 * email's text receipt all read the same shape, and the defaults below are exactly the words the receipt
 * had before it became editable, so nothing changes until the owner changes it.
 *
 * Stored as one StoreSetting row (`receipt_settings`); the store's name, address, phone and email at the top
 * are NOT in it — those stay the store's own details (`store_info`, Settings → Store), so the receipt, the
 * contact page and every email always agree.
 */

/** Every label the receipt can rename, with where it appears — the editor lists them in this order. */
export const RECEIPT_LABELS = [
  { key: "order", label: "Order", hint: "“Order #IC-…” under the title" },
  { key: "issued", label: "Issued", hint: "the date the receipt was issued" },
  { key: "orderStatus", label: "Order status", hint: "e.g. Order placed / Shipped" },
  { key: "payment", label: "Payment", hint: "how it is paid and whether it has been" },
  { key: "billedTo", label: "Billed to", hint: "the customer's name, email and phone" },
  { key: "shipTo", label: "Ship to", hint: "the delivery address" },
  { key: "item", label: "Item", hint: "table column — the product" },
  { key: "variant", label: "Variant", hint: "table column — size and colour" },
  { key: "qty", label: "Qty", hint: "table column — how many" },
  { key: "unitPrice", label: "Unit price", hint: "table column — price of one" },
  { key: "lineTotal", label: "Total", hint: "table column — price of the line" },
  { key: "subtotal", label: "Subtotal", hint: "totals — before delivery and coupon" },
  { key: "coupon", label: "Coupon", hint: "totals — the coupon taken off" },
  { key: "deliveryFee", label: "Delivery fee", hint: "totals — what delivery costs" },
  { key: "total", label: "Total", hint: "totals — what the customer pays" },
  { key: "advancePaid", label: "Advance paid", hint: "totals — an advance already received" },
  { key: "paidInFull", label: "Paid in full", hint: "totals — once everything is paid" },
  { key: "balanceDue", label: "Balance due on delivery", hint: "totals — what is left to pay" },
] as const;

export type ReceiptLabelKey = (typeof RECEIPT_LABELS)[number]["key"];
export type ReceiptLabels = Record<ReceiptLabelKey, string>;

/** Which logo the top of the receipt shows: the drawn crayon monogram, the logo uploaded under Brand identity, or none. */
export type ReceiptLogo = "default" | "brand" | "none";
export const RECEIPT_LOGO_CHOICES: readonly ReceiptLogo[] = ["default", "brand", "none"];

export type ReceiptSettings = {
  /** The big heading ("Receipt"). */
  title: string;
  /** The line in the middle of the footer ("Thanks for standing out."). Empty hides it. */
  thanks: string;
  /** The small line under it ("Questions about this order? …"). Empty hides it. */
  questions: string;
  /** Anything extra at the foot of the receipt — a return or exchange policy, say. Empty = nothing. */
  note: string;
  /** What a preorder receipt says under its totals. Empty hides it. */
  preorderNote: string;
  logo: ReceiptLogo;
  labels: ReceiptLabels;
};

export const DEFAULT_RECEIPT_LABELS: ReceiptLabels = Object.fromEntries(RECEIPT_LABELS.map((l) => [l.key, l.label])) as ReceiptLabels;

export const DEFAULT_RECEIPT_SETTINGS: ReceiptSettings = {
  title: "Receipt",
  thanks: "Thanks for standing out.",
  questions: "Questions about this order? {storeEmail} · {storePhone}",
  note: "",
  preorderNote: "Preorder Now and Our Sales Agent Will Reach Out.",
  logo: "default",
  labels: DEFAULT_RECEIPT_LABELS,
};

/** What the free-text lines can mention — the store's details (so a changed phone number follows) and the order's number. */
export const RECEIPT_PLACEHOLDERS = [
  { name: "storeName", hint: "the store's name" },
  { name: "storeEmail", hint: "the store's email" },
  { name: "storePhone", hint: "the store's phone" },
  { name: "storeAddress", hint: "the store's address" },
  { name: "orderNumber", hint: "this order's number" },
] as const;
const PLACEHOLDER_NAMES: readonly string[] = RECEIPT_PLACEHOLDERS.map((p) => p.name);

export const RECEIPT_LIMITS = {
  title: 30,
  label: 32,
  thanks: 120,
  questions: 200,
  note: 600,
  noteLines: 8,
  preorderNote: 200,
} as const;

export type ReceiptTextVars = { storeName: string; storeEmail: string; storePhone: string; storeAddress: string; orderNumber: string };

/** Puts the store's details and the order number where the {placeholders} are; the unknown ones are left as written. */
export function fillReceiptText(text: string, vars: ReceiptTextVars): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? vars[name as keyof ReceiptTextVars] : match));
}

/** The values the free-text lines are filled with, from the store's details and an order number. */
export function receiptTextVars(store: { name: string; email: string; phone: string; address: string }, orderNumber: string): ReceiptTextVars {
  return { storeName: store.name, storeEmail: store.email, storePhone: store.phone, storeAddress: store.address, orderNumber };
}

function unknownPlaceholders(text: string): string[] {
  const unknown = new Set<string>();
  for (const m of text.matchAll(/\{(\w+)\}/g)) if (!PLACEHOLDER_NAMES.includes(m[1])) unknown.add(m[1]);
  return [...unknown];
}

/** One line of text: control characters and line breaks become spaces, runs of spaces collapse, the ends are trimmed. */
function oneLine(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim() : "";
}

/** Several lines: line breaks are kept (at most one blank line in a row), other control characters go, each line is trimmed. */
function manyLines(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) => (c === "\n" ? c : ""))
    .split("\n")
    .map((l) => l.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The settings as stored, made safe to use: anything missing or not text falls back to the default for it, so a
 * half-written or older row (or none at all) always gives a complete, printable receipt. Used when READING — what
 * is typed into the editor goes through checkReceiptSettings, which refuses instead of quietly repairing.
 */
export function parseReceiptSettings(raw: unknown): ReceiptSettings {
  const d = DEFAULT_RECEIPT_SETTINGS;
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const text = (v: unknown, fallback: string, max: number, required: boolean) => {
    if (typeof v !== "string") return fallback;
    const clean = oneLine(v).slice(0, max);
    if (clean) return clean;
    return required ? fallback : ""; // a line that may be left empty stays empty (it is hidden on the receipt)
  };
  const labelsRaw = r.labels && typeof r.labels === "object" ? (r.labels as Record<string, unknown>) : {};
  const labels = { ...DEFAULT_RECEIPT_LABELS };
  for (const { key } of RECEIPT_LABELS) labels[key] = text(labelsRaw[key], d.labels[key], RECEIPT_LIMITS.label, true);
  return {
    title: text(r.title, d.title, RECEIPT_LIMITS.title, true),
    thanks: text(r.thanks, d.thanks, RECEIPT_LIMITS.thanks, false),
    questions: text(r.questions, d.questions, RECEIPT_LIMITS.questions, false),
    note: typeof r.note === "string" ? manyLines(r.note).slice(0, RECEIPT_LIMITS.note) : d.note,
    preorderNote: text(r.preorderNote, d.preorderNote, RECEIPT_LIMITS.preorderNote, false),
    logo: RECEIPT_LOGO_CHOICES.includes(r.logo as ReceiptLogo) ? (r.logo as ReceiptLogo) : d.logo,
    labels,
  };
}

export type ReceiptCheck = { ok: true; settings: ReceiptSettings } | { ok: false; error: string };

/** Checks what the editor sends before it is saved: tidies it, and refuses (in words) what can't be used. */
export function checkReceiptSettings(input: unknown): ReceiptCheck {
  if (!input || typeof input !== "object") return { ok: false, error: "Nothing to save." };
  const r = input as Record<string, unknown>;
  const labelsRaw = r.labels && typeof r.labels === "object" ? (r.labels as Record<string, unknown>) : {};
  const L = RECEIPT_LIMITS;

  const title = oneLine(r.title);
  if (!title) return { ok: false, error: "The title can't be empty." };
  if (title.length > L.title) return { ok: false, error: `The title can be at most ${L.title} characters.` };

  const labels = { ...DEFAULT_RECEIPT_LABELS };
  for (const { key, label } of RECEIPT_LABELS) {
    const value = oneLine(labelsRaw[key]);
    if (!value) return { ok: false, error: `The “${label}” label can't be empty.` };
    if (value.length > L.label) return { ok: false, error: `The “${label}” label can be at most ${L.label} characters.` };
    labels[key] = value;
  }

  const thanks = oneLine(r.thanks);
  const questions = oneLine(r.questions);
  const preorderNote = oneLine(r.preorderNote);
  const note = manyLines(r.note);
  const texts: { name: string; value: string; max: number }[] = [
    { name: "thank-you line", value: thanks, max: L.thanks },
    { name: "questions line", value: questions, max: L.questions },
    { name: "preorder note", value: preorderNote, max: L.preorderNote },
    { name: "extra note", value: note, max: L.note },
  ];
  for (const { name, value, max } of texts) {
    if (value.length > max) return { ok: false, error: `The ${name} can be at most ${max} characters.` };
  }
  if (note.split("\n").length > L.noteLines) return { ok: false, error: `The extra note can be at most ${L.noteLines} lines.` };

  for (const { name, value: text } of texts) {
    const unknown = unknownPlaceholders(text);
    if (unknown.length) {
      return { ok: false, error: `The ${name} has ${unknown.map((u) => `{${u}}`).join(", ")}, which isn't something a receipt can fill in. Use ${RECEIPT_PLACEHOLDERS.map((p) => `{${p.name}}`).join(", ")}.` };
    }
  }

  if (!RECEIPT_LOGO_CHOICES.includes(r.logo as ReceiptLogo)) return { ok: false, error: "Choose which logo the receipt shows." };

  return {
    ok: true,
    settings: { title, thanks, questions, note, preorderNote, logo: r.logo as ReceiptLogo, labels },
  };
}

/** Do two sets of settings read the same on a receipt? (Used to tell "still the defaults" from "edited".) */
export function sameReceiptSettings(a: ReceiptSettings, b: ReceiptSettings): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export const STORE_DETAIL_LIMITS = { name: 80, address: 200, phone: 40, email: 120 } as const;

export type StoreDetailsCheck =
  | { ok: true; details: { name: string; address: string; phone: string; email: string } }
  | { ok: false; error: string };

/**
 * The store details shown at the top of the receipt. They are the same ones as Settings → Store (one record), so a
 * name and an email are required here too — an email goes out "from" them and customers are told to write to them.
 */
export function checkStoreDetails(input: unknown): StoreDetailsCheck {
  if (!input || typeof input !== "object") return { ok: false, error: "The store's details are missing." };
  const r = input as Record<string, unknown>;
  const name = oneLine(r.name);
  const address = oneLine(r.address);
  const phone = oneLine(r.phone);
  const email = oneLine(r.email);
  const L = STORE_DETAIL_LIMITS;
  if (!name) return { ok: false, error: "The store's name can't be empty." };
  if (!email) return { ok: false, error: "The store's email can't be empty." };
  if (!/^\S+@\S+\.\S+$/.test(email)) return { ok: false, error: "That doesn't look like an email address." };
  for (const [what, value, max] of [["name", name, L.name], ["address", address, L.address], ["phone number", phone, L.phone], ["email", email, L.email]] as const) {
    if (value.length > max) return { ok: false, error: `The store's ${what} can be at most ${max} characters.` };
  }
  return { ok: true, details: { name, address, phone, email } };
}
