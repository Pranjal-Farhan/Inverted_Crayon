"use client";

import { useActionState, useMemo, useRef, useState, type MouseEvent } from "react";
import { useCart } from "@/context/cart-context";
import { Button } from "@/components/ui/Button";
import { formatTaka } from "@/lib/money";
import { subscribeBackInStock } from "@/actions/back-in-stock";
import { Crown } from "@/components/brand/Crown";
import { APPAREL_SIZES, APPAREL_SIZES_XS, ONE_SIZE } from "@/lib/sizes";
import { PreorderGuidelinesDialog } from "@/components/storefront/PreorderGuidelinesDialog";
import type { PreorderGuidelinesData } from "@/lib/footer-defaults";

const SPLAT_COLORS = ["#ff2d84", "#c3f53a", "#26a7e6", "#ffd23b"];
type Splat = { id: number; x: number; y: number; size: number; color: string };

export type VariantOption = {
  id: string;
  size: string;
  color: string;
  colorHex: string | null;
  stockQty: number;
  price: number;
  /** Legacy per-unit amount (never shown or charged — COD only); null counts as 0. */
  preorderAdvanceAmount: number | null;
  /** The admin switched preorder off for this size: once sold out it stays plain SOLD OUT. */
  noPreorder: boolean;
  /** In stock but at or below this many = "low stock" (the "Low@" column in the product editor). */
  lowStockThreshold: number;
};

/** Every sold-out size is open to preorder, unless the admin switched it off (see product-view.ts). */
function variantPreorderEligible(v: VariantOption): boolean {
  return v.stockQty <= 0 && !v.noPreorder;
}

/** Same rule as the low-stock count on the admin Products list: some left, but no more than the size's own low number. */
function variantLowStock(v: VariantOption): boolean {
  return v.stockQty > 0 && v.stockQty <= v.lowStockThreshold;
}

type SizeState = "in-stock" | "low-stock" | "preorder" | "sold-out";

/**
 * What a size can be, each with its own colour scheme and a word that says so — the word is what
 * makes the row readable at a glance (colour on its own wasn't enough). Lime is in stock, cyan is in
 * stock but running low (the same cyan as the "Limited" tag), yellow is out of stock but open to
 * preorder, red is sold out. An idle tile is a tinted outline; the size that's picked fills solid in
 * its own colour, so a sold-out size can never pass for an available one. Preorder and sold-out
 * tiles are dashed (neither is in stock) and sold-out sizes are also crossed out, so the state never
 * depends on colour alone.
 */
const SIZE_LOOK: Record<SizeState, { word: string; note?: string; idle: string; idleWord: string; picked: string }> = {
  // The tints are mixed into solid colours (not see-through ones) so the page's faint background
  // doodles don't show through the tiles and muddy the writing.
  "in-stock": {
    word: "IN STOCK",
    idle: "border-lime bg-[color-mix(in_srgb,var(--color-ic-lime)_10%,var(--color-ic-ink))] text-paper hover:bg-[color-mix(in_srgb,var(--color-ic-lime)_24%,var(--color-ic-ink))]",
    idleWord: "text-lime",
    picked: "border-lime bg-lime text-ink",
  },
  "low-stock": {
    word: "LOW STOCK",
    idle: "border-cyan bg-[color-mix(in_srgb,var(--color-ic-cyan)_10%,var(--color-ic-ink))] text-paper hover:bg-[color-mix(in_srgb,var(--color-ic-cyan)_24%,var(--color-ic-ink))]",
    idleWord: "text-cyan",
    picked: "border-cyan bg-cyan text-ink",
  },
  preorder: {
    // A preorder size is a sold-out size — the box says both, so nobody reads it as "in stock".
    note: "SOLD OUT",
    word: "PREORDER",
    idle: "border-dashed border-yellow bg-[color-mix(in_srgb,var(--color-ic-yellow)_10%,var(--color-ic-ink))] text-yellow hover:bg-[color-mix(in_srgb,var(--color-ic-yellow)_24%,var(--color-ic-ink))]",
    idleWord: "",
    picked: "border-yellow bg-yellow text-ink",
  },
  "sold-out": {
    word: "SOLD OUT",
    idle: "cursor-not-allowed border-dashed border-error/70 bg-[color-mix(in_srgb,var(--color-ic-error)_10%,var(--color-ic-ink))] text-error",
    idleWord: "",
    picked: "border-error bg-error text-ink",
  },
};

type ColorStatus = "in-stock" | "preorder" | "sold-out";

/** Whether a color has anything to buy, in the same colors as the size boxes: lime = at least one
 * size in stock, yellow = nothing in stock but open to preorder, red = sold out. */
const COLOR_STATUS: Record<ColorStatus, { word: string; dot: string; text: string }> = {
  "in-stock": { word: "In stock", dot: "bg-lime", text: "text-lime" },
  preorder: { word: "Preorder", dot: "bg-yellow", text: "text-yellow" },
  "sold-out": { word: "Sold out", dot: "bg-error", text: "text-error" },
};

export function AddToCartForm({
  productId,
  slug,
  title,
  variants,
  accentColor,
  deliveryChargeInsideDhaka = null,
  deliveryChargeOutsideDhaka = null,
  preorderGuidelines,
}: {
  productId: string;
  slug: string;
  title: string;
  variants: VariantOption[];
  accentColor: string;
  /** Product-level shipping override, snapshotted onto the cart line — null uses the store default. */
  deliveryChargeInsideDhaka?: number | null;
  deliveryChargeOutsideDhaka?: number | null;
  /** The admin's preorder guidelines (Admin → Footer), or null to show no "Preorder guidelines" button. */
  preorderGuidelines: PreorderGuidelinesData | null;
}) {
  const colors = useMemo(() => [...new Set(variants.map((v) => v.color))], [variants]);
  // Per color, across all its sizes: anything in stock → in stock; else anything open to preorder →
  // preorder; else sold out.
  const colorStatus = useMemo(() => {
    const out = new Map<string, ColorStatus>();
    for (const c of colors) {
      const own = variants.filter((v) => v.color === c);
      out.set(c, own.some((v) => v.stockQty > 0) ? "in-stock" : own.some(variantPreorderEligible) ? "preorder" : "sold-out");
    }
    return out;
  }, [colors, variants]);
  const statusGroups = (["in-stock", "preorder", "sold-out"] as const)
    .map((status) => ({ status, names: colors.filter((c) => colorStatus.get(c) === status) }))
    .filter((g) => g.names.length > 0);
  const everyColorInStock = statusGroups.length === 1 && statusGroups[0].status === "in-stock";
  // Every color comes in the same sizes (the admin picks them per product, in
  // ProductEditorForm.tsx) — shown in the standard order left to right regardless of which size was
  // saved first. A size that's out of stock gets the sold-out / preorder treatment below; a size the
  // product simply doesn't come in isn't shown at all (and for legacy data where one color lacks a
  // size the others have, `v` comes back undefined and that button is disabled like a sold-out one).
  const sizes = useMemo(() => {
    if (variants.some((v) => v.size === ONE_SIZE)) return [ONE_SIZE];
    // Only the sizes this product actually comes in — the admin can leave sizes out (e.g. no XXXL).
    const have = new Set(variants.map((v) => v.size));
    const list = APPAREL_SIZES_XS.filter((s) => have.has(s));
    return list.length > 0 ? list : [...APPAREL_SIZES];
  }, [variants]);

  const oneSize = sizes[0] === ONE_SIZE;

  const [color, setColor] = useState(colors[0]);
  // Start on the first size that's in stock for the first color (not just the first size — a size like
  // XS can be sold out, and the page shouldn't open on "Preorder" when other sizes can be bought now).
  const [size, setSize] = useState(
    () => sizes.find((s) => variants.some((v) => v.color === colors[0] && v.size === s && v.stockQty > 0)) ?? sizes[0],
  );
  const [qty, setQty] = useState(1);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [guidelinesOpen, setGuidelinesOpen] = useState(false);
  const { addLine } = useCart();
  const [notifyState, notifyAction, notifyPending] = useActionState(subscribeBackInStock, null);

  const splatZoneRef = useRef<HTMLDivElement>(null);
  const [splats, setSplats] = useState<Splat[]>([]);
  const splatIdRef = useRef(0);

  function spawnSplat(e: MouseEvent) {
    const zone = splatZoneRef.current;
    if (!zone) return;
    const r = zone.getBoundingClientRect();
    const id = splatIdRef.current++;
    const splat: Splat = {
      id,
      x: e.clientX - r.left,
      y: e.clientY - r.top,
      size: 50 + Math.random() * 50,
      color: SPLAT_COLORS[Math.floor(Math.random() * SPLAT_COLORS.length)],
    };
    setSplats((prev) => [...prev, splat]);
    setTimeout(() => setSplats((prev) => prev.filter((s) => s.id !== id)), 750);
  }

  const variant = variants.find((v) => v.color === color && v.size === size);
  const variantStock = variant?.stockQty ?? 0;
  const preorderEligible = Boolean(variant) && variantPreorderEligible(variant!);
  const soldOut = Boolean(variant) && variantStock <= 0 && !preorderEligible;
  const canAdd = Boolean(variant) && (variantStock > 0 || preorderEligible);
  const advancePerUnit = preorderEligible ? (variant!.preorderAdvanceAmount ?? 0) : 0;

  return (
    <div>
      <p className="optlab mb-2 font-label text-sm tracking-[1.6px] text-muted">
        COLOR{colors.length === 1 ? ` — ${colors[0]}` : ""}
      </p>
      {/* Which colors can be bought, right above the swatches (each swatch carries the same mark). */}
      <div className="mb-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]" data-testid="color-stock">
        {everyColorInStock ? (
          <span className="flex items-center gap-1.5">
            <span aria-hidden className={`inline-block h-2 w-2 ${COLOR_STATUS["in-stock"].dot}`} />
            <span className={`font-semibold ${COLOR_STATUS["in-stock"].text}`}>{colors.length === 1 ? "In stock" : "All colors in stock"}</span>
          </span>
        ) : (
          statusGroups.map(({ status, names }) => (
            <span key={status} className="flex items-baseline gap-1.5">
              <span aria-hidden className={`inline-block h-2 w-2 ${COLOR_STATUS[status].dot}`} />
              <span className={`font-semibold ${COLOR_STATUS[status].text}`}>
                {COLOR_STATUS[status].word}
                {colors.length > 1 ? ":" : ""}
              </span>
              {colors.length > 1 && <span className="text-paper">{names.join(", ")}</span>}
            </span>
          ))
        )}
      </div>
      <div className="mb-5.5 flex flex-wrap gap-2.5">
        {colors.map((c) => {
          const swatch = variants.find((v) => v.color === c)?.colorHex ?? "#444";
          const status = colorStatus.get(c) ?? "sold-out";
          const word = COLOR_STATUS[status].word.toLowerCase();
          return (
            <span key={c} className="relative inline-flex">
              <button
                onClick={() => setColor(c)}
                aria-label={`${c}, ${word}`}
                aria-pressed={color === c}
                title={`${c} — ${word}`}
                className={`h-[26px] w-[26px] rounded-full border-2 ${color === c ? "border-white" : "border-[#444]"} ${status === "sold-out" ? "opacity-50" : ""}`}
                style={{ background: swatch }}
              />
              {status === "sold-out" && (
                // A sold-out color is also crossed through, so it doesn't depend on the dot's color alone.
                <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
                  <span className="absolute left-1/2 top-1/2 h-[2px] w-[40px] -translate-x-1/2 -translate-y-1/2 -rotate-45 bg-error" />
                </span>
              )}
              <span aria-hidden className={`pointer-events-none absolute -right-1 -top-1 h-[9px] w-[9px] border border-ink ${COLOR_STATUS[status].dot}`} />
            </span>
          );
        })}
      </div>

      <p className="optlab mb-2 font-label text-sm tracking-[1.6px] text-muted">SIZE</p>
      {/* Six equal columns, so the whole row of sizes (and its written statuses) fits a phone's width. */}
      <div className={`mb-5.5 ${oneSize ? "flex" : sizes.length > 6 ? "grid max-w-[440px] grid-cols-4 gap-1.5 min-[480px]:grid-cols-7" : "grid max-w-[440px] grid-cols-6 gap-1.5"}`}>
        {sizes.map((s) => {
          const v = variants.find((x) => x.size === s && x.color === color);
          const vEligible = Boolean(v) && variantPreorderEligible(v!);
          const disabled = !v || (v.stockQty <= 0 && !vEligible);
          const look = SIZE_LOOK[disabled ? "sold-out" : vEligible ? "preorder" : v && variantLowStock(v) ? "low-stock" : "in-stock"];
          const picked = size === s;
          return (
            <button
              key={s}
              onClick={() => !disabled && setSize(s)}
              disabled={disabled}
              aria-pressed={picked}
              title={v && v.stockQty <= 0 ? (vEligible ? "Sold out — open to preorder" : "Sold out") : undefined}
              // "One Size" is wider than a letter size's column, so that single tile sizes to its label
              // instead of wrapping onto a second line and being cut off.
              className={`flex min-h-[62px] flex-col items-center justify-center gap-1 border-2 font-label transition-colors ${
                oneSize ? "min-w-24 whitespace-nowrap px-4" : "w-full"
              } ${picked ? look.picked : look.idle}`}
            >
              <span className={`text-[18px] leading-none ${disabled ? "line-through" : ""}`}>{s}</span>
              {look.note && (
                <span className={`whitespace-nowrap text-[9px] leading-none tracking-[0.3px] min-[360px]:tracking-[0.6px] ${picked ? "" : "text-error"}`}>{look.note}</span>
              )}
              {/* Slightly tighter lettering on the narrowest phones, where "LOW STOCK" would otherwise touch the edges. */}
              <span className={`whitespace-nowrap text-[10px] leading-none tracking-[0.3px] min-[360px]:tracking-[0.7px] ${picked ? "" : look.idleWord}`}>{look.word}</span>
            </button>
          );
        })}
      </div>

      {preorderEligible && (
        <div key={variant?.id ?? "none"} className="preorder-pulse mb-4 flex items-center gap-2.5 border border-dashed border-yellow bg-yellow/[0.07] px-3.5 py-2.5 text-sm">
          <Crown className="h-[22px] w-6 shrink-0 text-yellow" />
          <span>
            This size is sold out, but it&apos;s open to preorder — our sales agent will reach out.{" "}
          </span>
        </div>
      )}

      <div ref={splatZoneRef} className="relative mb-4.5 flex gap-3">
        {splats.map((s) => (
          <span
            key={s.id}
            className="ink-splat"
            style={{ left: s.x, top: s.y, width: s.size, height: s.size, background: s.color }}
          />
        ))}
        <div className="flex border border-line-2">
          <button className="w-10 font-impact text-lg" onClick={() => setQty((q) => Math.max(1, q - 1))}>
            −
          </button>
          <span className="grid w-11 place-items-center font-impact">{qty}</span>
          <button
            className="w-10 font-impact text-lg"
            onClick={() => setQty((q) => Math.min(variant ? (preorderEligible ? 99 : variant.stockQty) : 99, q + 1))}
          >
            +
          </button>
        </div>

        {soldOut ? (
          <Button variant="ghost" className="min-w-0 flex-1" arrow={false} onClick={() => setNotifyOpen(true)}>
            Notify me
          </Button>
        ) : (
          <Button
            className={`min-w-0 flex-1 ${preorderEligible ? "!bg-yellow" : ""}`}
            disabled={!canAdd}
            onClick={(e) => {
              if (!variant) return;
              spawnSplat(e);
              addLine({
                variantId: variant.id,
                productId,
                slug,
                title,
                size: variant.size,
                color: variant.color,
                colorHex: variant.colorHex,
                accentColor,
                unitPrice: variant.price,
                qty,
                isPreorder: preorderEligible,
                preorderAdvanceAmount: preorderEligible ? advancePerUnit : null,
                deliveryChargeInsideDhaka,
                deliveryChargeOutsideDhaka,
                maxQty: preorderEligible ? 99 : variant.stockQty,
              });
            }}
          >
            {preorderEligible ? "Preorder" : "Add to cart"}
          </Button>
        )}
      </div>
      {/* Right under the Preorder button, only while a preorder size is picked. */}
      {preorderEligible && preorderGuidelines && (
        <button
          type="button"
          onClick={() => setGuidelinesOpen(true)}
          aria-haspopup="dialog"
          className="mb-4.5 -mt-1 flex w-full items-center justify-center gap-2 border border-dashed border-yellow px-4 py-2.5 font-label text-[15px] tracking-[1.2px] text-yellow transition-colors hover:bg-yellow/10"
        >
          <Crown className="h-[16px] w-[18px] shrink-0" />
          {preorderGuidelines.title}
        </button>
      )}
      {variant && (
        <p className="text-[13px] text-muted">
          {formatTaka(variant.price)}
          {" · "}
          {/* Same colours as the size tiles above, so the line under the buttons agrees with the picked size. */}
          {preorderEligible ? (
            <>
              <span className="text-error">Sold out in this size</span>
              {" · "}
              <span className="text-yellow">Preorder Now and Our Sales Agent Will Reach Out</span>
            </>
          ) : variantStock > 0 ? (
            variantLowStock(variant) ? (
              <span className="text-cyan">Only {variantStock} left</span>
            ) : (
              <span className="text-lime">{variantStock} in stock</span>
            )
          ) : (
            <span className="text-error">Sold out in this size</span>
          )}
        </p>
      )}

      {notifyOpen && (
        <div className="overlay-fade-in fixed inset-0 z-[250] grid place-items-center bg-black/70 p-4" onClick={() => setNotifyOpen(false)}>
          <div
            className="w-full max-w-[380px] border border-line bg-panel p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-impact text-xl uppercase">Notify me</h3>
            <p className="mt-1 text-sm text-muted">Gone for now. Want it back? We&apos;ll email you.</p>
            {notifyState?.ok ? (
              <p className="mt-4 text-sm text-lime">{notifyState.message}</p>
            ) : (
              <form action={notifyAction} className="mt-4">
                <input type="hidden" name="variantId" value={variant?.id ?? ""} />
                <input
                  type="email"
                  name="email"
                  required
                  placeholder="you@email.com"
                  className="w-full border border-line-2 bg-ink px-3.5 py-2.5 outline-none focus:border-lime"
                />
                {notifyState && !notifyState.ok && (
                  <p className="mt-1.5 text-[12px] text-error">{notifyState.message}</p>
                )}
                <Button className="mt-3 w-full" arrow={false} type="submit" loading={notifyPending}>
                  Notify me
                </Button>
              </form>
            )}
          </div>
        </div>
      )}

      {preorderGuidelines && (
        <PreorderGuidelinesDialog open={guidelinesOpen} data={preorderGuidelines} onClose={() => setGuidelinesOpen(false)} />
      )}
    </div>
  );
}
