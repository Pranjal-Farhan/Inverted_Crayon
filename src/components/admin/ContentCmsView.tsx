"use client";

import Image from "next/image";
import { useRef, useState, useTransition } from "react";
import {
  saveHomeHero,
  saveFeaturedDrop,
  setFeaturedDropEnabled,
  uploadLogoImage,
  uploadHeroImages,
  saveGenderHero,
  uploadGenderHeroImage,
  saveGenderCards,
  uploadGenderCardImage,
  saveMarquee,
  saveOrderEmail,
  resetOrderEmail,
} from "@/actions/admin-content";
import { TemplateEditor, type EditorActions, type EditorConfig } from "@/components/admin/TemplateEditor";
import { ORDER_EMAIL_KEYS, PREORDER_EMAIL_KEYS, TEMPLATE_BY_KEY } from "@/lib/message-templates";
import { clampHeroCount, HERO_AUTOPLAY_MS, HERO_MAX_COUNT, HERO_MIN_COUNT, type HeroData, type HeroSource } from "@/lib/hero-defaults";
import type { GenderHeroData } from "@/lib/gender-hero-defaults";
import type { GenderCardsData } from "@/lib/gender-cards-defaults";
import { MARQUEE_MIN_LINES, MARQUEE_MAX_LINES, type MarqueeData } from "@/lib/marquee-defaults";
import { Panel } from "@/components/admin/Panel";
import { ReceiptEditor } from "@/components/admin/ReceiptEditor";
import type { ReceiptSettings } from "@/lib/receipt-settings";
import type { StoreInfo } from "@/lib/store-info-defaults";

/** The Order emails and Preorder emails sections save through the Content CMS's own (admin-only) actions. */
const ORDER_EMAIL_ACTIONS: EditorActions = {
  save: ({ key, subject, body, enabled }) => saveOrderEmail({ key, ...(subject !== undefined ? { subject } : {}), body, enabled }),
  reset: resetOrderEmail,
};

/** The order emails that are not preorder emails — the preorder ones have a section of their own. */
const STAGE_EMAIL_KEYS = ORDER_EMAIL_KEYS.filter((k) => !(PREORDER_EMAIL_KEYS as readonly string[]).includes(k));

const SECTIONS = [
  ["brand", "Brand identity"],
  ["hero", "Homepage hero"],
  ["marquee", "Marquee ticker"],
  ["featured-drop", "Featured drop"],
  ["gender-heroes", "Gender hub heroes"],
  ["category-cards", "Category cards"],
  ["order-emails", "Order emails"],
  ["preorder-emails", "Preorder emails"],
  ["receipt", "Receipt"],
] as const;

export function ContentCmsView({
  hero,
  featuredProductId,
  featuredEnabled,
  products,
  menHero,
  womenHero,
  genderCards,
  marquee,
  orderEmails,
  receipt,
  store,
}: {
  hero: HeroData;
  featuredProductId: string | null;
  featuredEnabled: boolean;
  products: { id: string; title: string }[];
  menHero: GenderHeroData;
  womenHero: GenderHeroData;
  genderCards: GenderCardsData;
  marquee: MarqueeData;
  /** The order emails' current subject, message and on/off switch, by template key. */
  orderEmails: Record<string, EditorConfig>;
  /** The receipt's wording, labels and logo choice, and the store's details at the top of it. */
  receipt: ReceiptSettings;
  store: StoreInfo;
}) {
  const [data, setData] = useState(hero);
  const [productId, setProductId] = useState(featuredProductId ?? "");
  const [featuredOn, setFeaturedOn] = useState(featuredEnabled);
  const [featuredToggling, setFeaturedToggling] = useState(false);
  const [featuredError, setFeaturedError] = useState<string | null>(null);
  const [heroPick, setHeroPick] = useState("");
  const [pending, startTransition] = useTransition();
  const [saved, setSaved] = useState<string | null>(null);
  const [uploading, setUploading] = useState<"logo" | "hero" | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const heroInputRef = useRef<HTMLInputElement>(null);

  const [menHeroData, setMenHeroData] = useState(menHero);
  const [womenHeroData, setWomenHeroData] = useState(womenHero);
  const [genderHeroUploading, setGenderHeroUploading] = useState<"MEN" | "WOMEN" | null>(null);
  const [genderHeroError, setGenderHeroError] = useState<string | null>(null);
  const menHeroInputRef = useRef<HTMLInputElement>(null);
  const womenHeroInputRef = useRef<HTMLInputElement>(null);

  const [marqueeData, setMarqueeData] = useState(marquee);
  const [marqueeError, setMarqueeError] = useState<string | null>(null);

  function updateMarqueeLine(i: number, value: string) {
    setMarqueeData((m) => ({ lines: m.lines.map((l, idx) => (idx === i ? value : l)) }));
  }
  function addMarqueeLine() {
    setMarqueeData((m) => (m.lines.length >= MARQUEE_MAX_LINES ? m : { lines: [...m.lines, ""] }));
  }
  function removeMarqueeLine(i: number) {
    setMarqueeData((m) => (m.lines.length <= MARQUEE_MIN_LINES ? m : { lines: m.lines.filter((_, idx) => idx !== i) }));
  }
  function handleSaveMarquee() {
    setMarqueeError(null);
    startTransition(async () => {
      const res = await saveMarquee(marqueeData);
      if (!res.ok) {
        setMarqueeError(res.error);
        return;
      }
      flash("marquee");
    });
  }

  const [genderCardsData, setGenderCardsData] = useState(genderCards);
  const [genderCardUploading, setGenderCardUploading] = useState<"male" | "female" | null>(null);
  const [genderCardError, setGenderCardError] = useState<string | null>(null);
  const maleCardInputRef = useRef<HTMLInputElement>(null);
  const femaleCardInputRef = useRef<HTMLInputElement>(null);

  async function handleGenderCardFile(which: "male" | "female", file: File) {
    setGenderCardError(null);
    setGenderCardUploading(which);
    const formData = new FormData();
    formData.append("file", file);
    const res = await uploadGenderCardImage(which, formData);
    setGenderCardUploading(null);
    if (!res.ok) {
      setGenderCardError(res.error);
      return;
    }
    const next = { ...genderCardsData, [which === "male" ? "maleImageUrl" : "femaleImageUrl"]: res.url };
    setGenderCardsData(next);
    await saveGenderCards(next);
    flash(`${which}-card`);
  }

  function removeGenderCardImage(which: "male" | "female") {
    const next = { ...genderCardsData, [which === "male" ? "maleImageUrl" : "femaleImageUrl"]: null };
    setGenderCardsData(next);
    startTransition(async () => {
      await saveGenderCards(next);
    });
  }

  async function handleGenderHeroFile(gender: "MEN" | "WOMEN", file: File) {
    setGenderHeroError(null);
    setGenderHeroUploading(gender);
    const formData = new FormData();
    formData.append("file", file);
    const res = await uploadGenderHeroImage(gender, formData);
    setGenderHeroUploading(null);
    if (!res.ok) {
      setGenderHeroError(res.error);
      return;
    }
    const next = { imageUrl: res.url };
    if (gender === "MEN") setMenHeroData(next);
    else setWomenHeroData(next);
    await saveGenderHero(gender, next);
    flash(`${gender.toLowerCase()}-hero`);
  }

  function removeGenderHeroImage(gender: "MEN" | "WOMEN") {
    const next = { imageUrl: null };
    if (gender === "MEN") setMenHeroData(next);
    else setWomenHeroData(next);
    startTransition(async () => {
      await saveGenderHero(gender, next);
    });
  }

  function flash(key: string) {
    setSaved(key);
    setTimeout(() => setSaved(null), 2000);
  }

  async function persist(next: HeroData) {
    setData(next);
    await saveHomeHero(next);
  }

  async function handleLogoFile(file: File) {
    setUploadError(null);
    setUploading("logo");
    const formData = new FormData();
    formData.append("file", file);
    const res = await uploadLogoImage(formData);
    setUploading(null);
    if (!res.ok) {
      setUploadError(res.error);
      return;
    }
    await persist({ ...data, logoImageUrl: res.url });
  }

  async function handleHeroFiles(fileList: FileList) {
    setUploadError(null);
    setUploading("hero");
    const formData = new FormData();
    Array.from(fileList).forEach((f) => formData.append("files", f));
    const res = await uploadHeroImages(formData);
    setUploading(null);
    if (!res.ok) {
      setUploadError(res.error);
      return;
    }
    await persist({ ...data, heroImages: [...data.heroImages, ...res.urls] });
    setUploadError(res.failed.length > 0 ? res.failed.map((f) => `"${f.name}": ${f.error}`).join(" ") : null);
  }

  function removeHeroImage(url: string) {
    startTransition(async () => {
      await persist({ ...data, heroImages: data.heroImages.filter((u) => u !== url) });
    });
  }

  // The slideshow's product list and settings are part of the hero's data, so they go live with the
  // hero's own Publish button, like its text does.
  const productTitles = new Map(products.map((p) => [p.id, p.title]));
  const pickableProducts = products.filter((p) => !data.heroProductIds.includes(p.id));

  function addHeroProduct() {
    if (!heroPick || data.heroProductIds.length >= HERO_MAX_COUNT) return;
    setData((d) => (d.heroProductIds.includes(heroPick) ? d : { ...d, heroProductIds: [...d.heroProductIds, heroPick] }));
    setHeroPick("");
  }
  function moveHeroProduct(index: number, by: -1 | 1) {
    setData((d) => {
      const target = index + by;
      if (target < 0 || target >= d.heroProductIds.length) return d;
      const ids = [...d.heroProductIds];
      [ids[index], ids[target]] = [ids[target], ids[index]];
      return { ...d, heroProductIds: ids };
    });
  }
  function removeHeroProduct(id: string) {
    setData((d) => ({ ...d, heroProductIds: d.heroProductIds.filter((x) => x !== id) }));
  }

  // The Featured drop switch saves the moment it is pressed — no Publish needed — so "turn it off"
  // does what it says straight away. It goes back to how it was if the save does not go through.
  async function toggleFeaturedDrop() {
    const next = !featuredOn;
    setFeaturedError(null);
    setFeaturedToggling(true);
    setFeaturedOn(next);
    try {
      await setFeaturedDropEnabled(next);
      flash("drop-switch");
    } catch {
      setFeaturedOn(!next);
      setFeaturedError("That didn't save, so nothing changed. Please try again.");
    } finally {
      setFeaturedToggling(false);
    }
  }

  return (
    <div>
      <nav aria-label="Sections on this page" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px]">
        <span className="font-label tracking-[1px] text-muted-2">JUMP TO</span>
        {SECTIONS.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="text-cyan hover:underline">
            {label}
          </a>
        ))}
      </nav>

      <Panel title="Brand identity" id="brand">
        <p className="mb-3 text-[13px] text-muted">
          The logo and brand name show up in the header and footer (and on receipts, if you choose the uploaded logo
          under Receipt, below). Leave the logo empty to keep the default drawn monogram.
        </p>
        <div className="mb-3.5">
          <label className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">Logo image</label>
          <div className="flex items-center gap-3">
            {data.logoImageUrl ? (
              <Image src={data.logoImageUrl} alt="Logo" width={48} height={48} className="h-12 w-12 border border-line-2 object-contain bg-panel-2" />
            ) : (
              <div className="grid h-12 w-12 place-items-center border border-dashed border-line-2 text-[10px] text-muted-2">
                default
              </div>
            )}
            <input
              ref={logoInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.[0]) handleLogoFile(e.target.files[0]);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => logoInputRef.current?.click()}
              disabled={uploading === "logo"}
              className="border border-line-2 px-3 py-1.5 text-[13px] hover:border-lime disabled:opacity-50"
            >
              {uploading === "logo" ? "Uploading…" : "Upload logo"}
            </button>
            {data.logoImageUrl && (
              <button
                type="button"
                onClick={() => persist({ ...data, logoImageUrl: null })}
                className="text-[13px] text-error hover:underline"
              >
                Remove
              </button>
            )}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2.5 desktop:grid-cols-2">
          <div>
            <label className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">Brand name</label>
            <input
              value={data.brandName}
              onChange={(e) => setData((d) => ({ ...d, brandName: e.target.value }))}
              className="w-full border border-line-2 bg-ink px-2.5 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">Motto</label>
            <input
              value={data.motto}
              onChange={(e) => setData((d) => ({ ...d, motto: e.target.value }))}
              className="w-full border border-line-2 bg-ink px-2.5 py-1.5 text-sm"
            />
          </div>
        </div>
      </Panel>

      <Panel title="Homepage hero" id="hero" className="mt-4.5">
        <p className="mb-3 text-[13px] text-muted">Edit the storefront hero without code deploys.</p>
        {(["eyebrow", "headline", "sub", "subBold", "badge"] as const).map((key) => (
          <div key={key} className="mb-2.5">
            <label className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">{key}</label>
            <input
              value={data[key]}
              onChange={(e) => setData((d) => ({ ...d, [key]: e.target.value }))}
              className="w-full border border-line-2 bg-ink px-2.5 py-1.5 text-sm"
            />
          </div>
        ))}
        <div className="mb-2.5">
          <label className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">Hero background color</label>
          <div className="flex items-center gap-2.5">
            <input
              type="color"
              value={data.backgroundColor ?? "#0c0c0d"}
              onChange={(e) => setData((d) => ({ ...d, backgroundColor: e.target.value }))}
              className="h-9 w-14 border border-line-2 bg-ink"
            />
            {data.backgroundColor && (
              <button
                type="button"
                onClick={() => setData((d) => ({ ...d, backgroundColor: null }))}
                className="text-[13px] text-cyan hover:underline"
              >
                Use default
              </button>
            )}
          </div>
        </div>

        <div className="mb-3 border-t border-line pt-3">
          <p className="font-label mb-1 text-[12px] tracking-[1px] text-muted">HERO SLIDESHOW</p>
          <p className="mb-2 text-[13px] text-muted">
            The pictures that slide by next to the headline. Customers can swipe them (or use the arrows), and tapping a
            product slide opens that product. It moves on by itself every {HERO_AUTOPLAY_MS / 1000} seconds.
          </p>
          <div role="radiogroup" aria-label="What the hero slideshow shows" className="flex flex-col gap-2 text-[13px]">
            {(
              [
                {
                  value: "NEWEST" as HeroSource,
                  label: "Newest products",
                  hint: "your newest products that have a photo, newest first. It updates by itself whenever you add a product.",
                },
                {
                  value: "PICKED" as HeroSource,
                  label: "Products I choose",
                  hint: "you pick which products, and the order they appear in.",
                },
                {
                  value: "IMAGES" as HeroSource,
                  label: "Pictures I upload",
                  hint: "plain pictures, not linked to a product (the way the hero used to work).",
                },
              ]
            ).map((opt) => (
              <label key={opt.value} className="flex cursor-pointer items-start gap-2">
                <input
                  type="radio"
                  name="heroSource"
                  checked={data.heroSource === opt.value}
                  onChange={() => setData((d) => ({ ...d, heroSource: opt.value }))}
                  className="mt-1 accent-lime"
                />
                <span>
                  <strong className="text-paper">{opt.label}</strong>
                  <span className="text-muted-2"> — {opt.hint}</span>
                </span>
              </label>
            ))}
          </div>

          {data.heroSource === "NEWEST" && (
            <div className="mt-3">
              <label htmlFor="hero-count" className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">
                How many products ({HERO_MIN_COUNT}–{HERO_MAX_COUNT})
              </label>
              <input
                id="hero-count"
                type="number"
                min={HERO_MIN_COUNT}
                max={HERO_MAX_COUNT}
                value={Number.isFinite(data.heroCount) ? data.heroCount : ""}
                onChange={(e) => setData((d) => ({ ...d, heroCount: e.target.value === "" ? NaN : Number(e.target.value) }))}
                onBlur={() => setData((d) => ({ ...d, heroCount: clampHeroCount(d.heroCount) }))}
                className="w-24 border border-line-2 bg-ink px-2.5 py-1.5 text-sm"
              />
            </div>
          )}

          {data.heroSource === "PICKED" && (
            <div className="mt-3">
              <label htmlFor="hero-pick" className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">
                Add a product ({data.heroProductIds.length} of {HERO_MAX_COUNT} chosen)
              </label>
              <div className="flex flex-wrap gap-2">
                <select
                  id="hero-pick"
                  value={heroPick}
                  onChange={(e) => setHeroPick(e.target.value)}
                  disabled={data.heroProductIds.length >= HERO_MAX_COUNT}
                  className="min-w-0 flex-1 border border-line-2 bg-ink px-2.5 py-1.5 text-sm"
                >
                  <option value="">Choose a product…</option>
                  {pickableProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={addHeroProduct}
                  disabled={!heroPick || data.heroProductIds.length >= HERO_MAX_COUNT}
                  className="border border-line-2 px-3 py-1.5 text-[13px] hover:border-lime disabled:opacity-40"
                >
                  + Add
                </button>
              </div>
              {data.heroProductIds.length > 0 ? (
                <ol className="mt-2 flex flex-col gap-1.5" aria-label="Products in the hero slideshow, in order">
                  {data.heroProductIds.map((id, i) => (
                    <li key={id} className="flex items-center gap-2 border border-line-2 bg-ink px-2.5 py-1.5 text-sm">
                      <span className="font-label w-6 shrink-0 text-muted-2">{String(i + 1).padStart(2, "0")}</span>
                      <span className="min-w-0 flex-1 truncate">
                        {productTitles.get(id) ?? <span className="text-muted-2">(no longer available)</span>}
                      </span>
                      <button
                        type="button"
                        onClick={() => moveHeroProduct(i, -1)}
                        disabled={i === 0}
                        aria-label={`Move ${productTitles.get(id) ?? "product"} up`}
                        className="h-7 w-7 border border-line-2 text-[13px] hover:border-lime disabled:opacity-30"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        onClick={() => moveHeroProduct(i, 1)}
                        disabled={i === data.heroProductIds.length - 1}
                        aria-label={`Move ${productTitles.get(id) ?? "product"} down`}
                        className="h-7 w-7 border border-line-2 text-[13px] hover:border-lime disabled:opacity-30"
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        onClick={() => removeHeroProduct(id)}
                        aria-label={`Remove ${productTitles.get(id) ?? "product"}`}
                        className="h-7 w-7 border border-line-2 text-[13px] text-error hover:border-error"
                      >
                        ✕
                      </button>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-2 text-[12px] text-muted-2">
                  Nothing chosen yet — until you add a product the hero shows your newest products instead.
                </p>
              )}
            </div>
          )}

          {data.heroSource === "IMAGES" && (
            <div className="mt-3">
              <label className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">Hero carousel images</label>
              <div className="mb-2 flex flex-wrap gap-2">
                {data.heroImages.map((url) => (
                  <div key={url} className="group relative h-16 w-16 overflow-hidden border border-line">
                    <Image src={url} alt="" fill sizes="64px" className="object-cover" />
                    <button
                      type="button"
                      onClick={() => removeHeroImage(url)}
                      aria-label="Remove image"
                      className="absolute right-0.5 top-0.5 hidden h-5 w-5 items-center justify-center rounded-full bg-ink/80 text-xs text-paper group-hover:flex"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
              <input
                ref={heroInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) handleHeroFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => heroInputRef.current?.click()}
                disabled={uploading === "hero"}
                className="border border-line-2 px-3 py-1.5 text-[13px] hover:border-lime disabled:opacity-50"
              >
                {uploading === "hero" ? "Uploading…" : "+ Add hero image"}
              </button>
              <p className="mt-1 text-[11px] text-muted-2">
                No images uploaded yet? The hero shows your newest products instead (or a styled placeholder if there
                are none). Add one or more to run a plain photo slideshow.
              </p>
            </div>
          )}
          <p className="mt-2 text-[11px] text-muted-2">
            Changes here go live when you press Publish. If your choice leaves nothing to show (no products with a photo,
            or no pictures uploaded), another source stands in so the hero is never left empty.
          </p>
        </div>

        {uploadError && <p className="mb-2 text-[13px] text-error">{uploadError}</p>}

        <button
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              // A count typed but not yet tidied (blank, 40…) is put in range before it is saved.
              const next = { ...data, heroCount: clampHeroCount(data.heroCount) };
              setData(next);
              await saveHomeHero(next);
              flash("hero");
            })
          }
          className="btn-primary mt-1 bg-lime px-4 py-2 font-impact text-sm text-ink disabled:opacity-50"
        >
          {saved === "hero" ? "Published ✓" : "Publish"}
        </button>
      </Panel>

      <Panel title="Marquee ticker" id="marquee" className="mt-4.5">
        <p className="mb-3 text-[13px] text-muted">
          The scrolling headline strip under the header, shown on every page. Enter {MARQUEE_MIN_LINES}–
          {MARQUEE_MAX_LINES} headlines, any length.
        </p>
        <div className="flex flex-col gap-2">
          {marqueeData.lines.map((line, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                value={line}
                onChange={(e) => updateMarqueeLine(i, e.target.value)}
                placeholder={`Headline ${i + 1}`}
                className="w-full border border-line-2 bg-ink px-2.5 py-1.5 text-sm"
              />
              <button
                type="button"
                onClick={() => removeMarqueeLine(i)}
                disabled={marqueeData.lines.length <= MARQUEE_MIN_LINES}
                className="shrink-0 border border-line-2 px-2.5 py-1.5 text-[13px] text-error hover:border-error disabled:opacity-30"
              >
                Remove
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={addMarqueeLine}
          disabled={marqueeData.lines.length >= MARQUEE_MAX_LINES}
          className="mt-2.5 border border-line-2 px-3 py-1.5 text-[13px] hover:border-lime disabled:opacity-40"
        >
          + Add headline
        </button>
        {marqueeError && <p className="mt-2 text-[13px] text-error">{marqueeError}</p>}
        <div className="mt-3">
          <button
            disabled={pending}
            onClick={handleSaveMarquee}
            className="btn-primary bg-lime px-4 py-2 font-impact text-sm text-ink disabled:opacity-50"
          >
            {saved === "marquee" ? "Published ✓" : "Publish"}
          </button>
        </div>
      </Panel>

      <Panel title="Featured drop" id="featured-drop" className="mt-4.5">
        <div className="mb-3.5 flex flex-wrap items-center gap-3">
          <span
            className={`font-label border px-2 py-0.5 text-[13px] tracking-[1.2px] ${
              featuredOn ? "border-lime text-lime" : "border-line-2 text-muted-2"
            }`}
          >
            {featuredOn ? "ON" : "OFF"}
          </span>
          <p className="min-w-0 flex-1 text-[13px] text-muted" aria-live="polite">
            {featuredOn
              ? "The Featured drop section is showing on the homepage."
              : "The Featured drop section is hidden — it does not show on the homepage."}
          </p>
          <button
            type="button"
            disabled={featuredToggling}
            onClick={toggleFeaturedDrop}
            className={
              featuredOn
                ? "border border-error px-4 py-2 font-impact text-sm text-error hover:bg-error/10 disabled:opacity-50"
                : "btn-primary bg-lime px-4 py-2 font-impact text-sm text-ink disabled:opacity-50"
            }
          >
            {featuredOn ? "Turn off" : "Turn on"}
          </button>
          {saved === "drop-switch" && <span className="text-[13px] text-lime">Saved ✓</span>}
        </div>
        {featuredError && <p className="mb-2 text-[13px] text-error">{featuredError}</p>}
        <p className="mb-3 text-[12px] text-muted-2">
          The switch works straight away — there is no need to press Publish. Turning it off only hides the section; the
          product chosen below is remembered for when you turn it back on.
        </p>
        <label htmlFor="featured-product" className="font-label mb-1.5 block text-[13px] tracking-[1.2px] text-muted">
          Featured product
        </label>
        <select
          id="featured-product"
          value={productId}
          onChange={(e) => setProductId(e.target.value)}
          className="w-full border border-line-2 bg-ink px-2.5 py-1.5 text-sm"
        >
          <option value="">Newest product (automatic)</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
        <button
          disabled={pending}
          onClick={() => startTransition(async () => { await saveFeaturedDrop(productId || null); flash("drop"); })}
          className="btn-primary mt-3 bg-lime px-4 py-2 font-impact text-sm text-ink disabled:opacity-50"
        >
          {saved === "drop" ? "Published ✓" : "Publish"}
        </button>
      </Panel>

      <Panel title="Gender hub heroes" id="gender-heroes" className="mt-4.5">
        <p className="mb-3 text-[13px] text-muted">
          The editorial banner at the top of <code className="text-muted-2">/men</code> and{" "}
          <code className="text-muted-2">/women</code>, behind the &quot;Shop Men/Women&quot; button. Leave it unset
          to keep the drawn placeholder.
        </p>
        {genderHeroError && <p className="mb-2 text-[13px] text-error">{genderHeroError}</p>}
        <div className="grid grid-cols-1 gap-4 desktop:grid-cols-2">
          {(
            [
              { gender: "MEN" as const, label: "Men", data: menHeroData, inputRef: menHeroInputRef },
              { gender: "WOMEN" as const, label: "Women", data: womenHeroData, inputRef: womenHeroInputRef },
            ]
          ).map(({ gender, label, data: gd, inputRef }) => (
            <div key={gender}>
              <label className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">{label} hero image</label>
              <div className="mb-2 aspect-[5/1.4] overflow-hidden border border-line-2 bg-panel-2">
                {gd.imageUrl ? (
                  <Image src={gd.imageUrl} alt="" width={400} height={112} className="h-full w-full object-cover" />
                ) : (
                  <div className="grid h-full place-items-center text-[11px] text-muted-2">default placeholder</div>
                )}
              </div>
              <input
                ref={inputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.[0]) handleGenderHeroFile(gender, e.target.files[0]);
                  e.target.value = "";
                }}
              />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  disabled={genderHeroUploading === gender}
                  className="border border-line-2 px-3 py-1.5 text-[13px] hover:border-lime disabled:opacity-50"
                >
                  {genderHeroUploading === gender ? "Uploading…" : gd.imageUrl ? "Change image" : "Upload image"}
                </button>
                {gd.imageUrl && (
                  <button type="button" onClick={() => removeGenderHeroImage(gender)} className="text-[13px] text-error hover:underline">
                    Remove
                  </button>
                )}
                {saved === `${gender.toLowerCase()}-hero` && <span className="text-[12px] text-lime">Saved ✓</span>}
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Shop by category — Male/Female cards" id="category-cards" className="mt-4.5">
        <p className="mb-3 text-[13px] text-muted">
          The two cards that open the homepage&apos;s &quot;Shop by category&quot; drill-down. Leave either unset to
          keep the drawn placeholder.
        </p>
        {genderCardError && <p className="mb-2 text-[13px] text-error">{genderCardError}</p>}
        <div className="grid grid-cols-1 gap-4 desktop:grid-cols-2">
          {(
            [
              { which: "male" as const, label: "Male", url: genderCardsData.maleImageUrl, inputRef: maleCardInputRef },
              { which: "female" as const, label: "Female", url: genderCardsData.femaleImageUrl, inputRef: femaleCardInputRef },
            ]
          ).map(({ which, label, url, inputRef }) => (
            <div key={which}>
              <label className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">{label} card image</label>
              <div className="mb-2 aspect-[4/5] overflow-hidden border border-line-2 bg-panel-2">
                {url ? (
                  <Image src={url} alt="" width={300} height={375} className="h-full w-full object-cover" />
                ) : (
                  <div className="grid h-full place-items-center text-[11px] text-muted-2">default placeholder</div>
                )}
              </div>
              <input
                ref={inputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.[0]) handleGenderCardFile(which, e.target.files[0]);
                  e.target.value = "";
                }}
              />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  disabled={genderCardUploading === which}
                  className="border border-line-2 px-3 py-1.5 text-[13px] hover:border-lime disabled:opacity-50"
                >
                  {genderCardUploading === which ? "Uploading…" : url ? "Change image" : "Upload image"}
                </button>
                {url && (
                  <button type="button" onClick={() => removeGenderCardImage(which)} className="text-[13px] text-error hover:underline">
                    Remove
                  </button>
                )}
                {saved === `${which}-card` && <span className="text-[12px] text-lime">Saved ✓</span>}
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Order emails" id="order-emails" className="mt-4.5">
        <p className="mb-1 max-w-[78ch] text-[13px] text-muted">
          The emails customers get as their order moves along: when it is placed, shipped, out for delivery and paid,
          when you record an advance, and when it is cancelled. Open one to change its subject and its message — write{" "}
          {"{placeholders}"} where a real value should go (the order number, the customer&apos;s name, what is left to
          pay…) and tap one to drop it in; the preview shows how it will read. Changes apply to the next email that is
          sent.
        </p>
        <p className="mb-3.5 max-w-[78ch] text-[12px] text-muted-2">
          An email goes out when you move an order to that stage on its page under Orders (the “Email the customer” box
          there is ticked by default), or record an advance. Switch a message off here to stop it being sent at all.
          These are the same messages as on the Templates page — change one in either place. An order that includes a
          preorder item gets its own “Preorder placed” email instead of “Order placed” — that one is under Preorder
          emails, below.
        </p>
        <div className="flex flex-col gap-3">
          {STAGE_EMAIL_KEYS.map((key) => (
            <TemplateEditor key={key} def={TEMPLATE_BY_KEY[key]} initial={orderEmails[key]} actions={ORDER_EMAIL_ACTIONS} collapsible />
          ))}
        </div>
      </Panel>

      <Panel title="Preorder emails" id="preorder-emails" className="mt-4.5">
        <p className="mb-1 max-w-[78ch] text-[13px] text-muted">
          The emails for an order that includes a preorder item — a size that was sold out when it was ordered. The
          customer gets “Preorder placed” where an ordinary order gets “Order placed”: whether they ordered on the
          website, or you recorded the order yourself under Finance → Sales (with “Email the customer” ticked). From
          then on it moves through the same shipped, out for delivery and paid emails as any other order. Open one to
          change its message — and the customer email&apos;s subject — and write {"{placeholders}"} where a real value
          should go; tap one to drop it in, and the preview shows how it will read. Changes apply to the next email
          that is sent.
        </p>
        <p className="mb-3.5 max-w-[78ch] text-[12px] text-muted-2">
          “New preorder” is the note you get at the store&apos;s email address when a customer preorders on the
          website — never for an order you record yourself. Switch a message off here to stop it being sent at all.
          These are the same messages as on the Templates page — change one in either place.
        </p>
        <div className="flex flex-col gap-3">
          {PREORDER_EMAIL_KEYS.map((key) => (
            <TemplateEditor key={key} def={TEMPLATE_BY_KEY[key]} initial={orderEmails[key]} actions={ORDER_EMAIL_ACTIONS} collapsible />
          ))}
        </div>
      </Panel>

      <Panel title="Receipt" id="receipt" className="mt-4.5">
        <p className="mb-1 max-w-[78ch] text-[13px] text-muted">
          What every order receipt says — the page you print from an order, the PDF attached to the order emails, and the
          text receipt in the team&apos;s emails. Change the wording, rename the labels in the table and totals, choose the logo, and
          set the store&apos;s details at the top; the preview shows the receipt as it will look. Receipts are drawn
          from these settings each time one is opened or sent, so a change applies to every receipt from then on,
          including those of orders already placed.
        </p>
        <p className="mb-3.5 max-w-[78ch] text-[12px] text-muted-2">
          To change a single order&apos;s receipt (its items, prices or address), edit the order itself.
        </p>
        <ReceiptEditor
          initial={receipt}
          store={store}
          brandLogoUrl={data.logoImageUrl}
          uploadingLogo={uploading === "logo"}
          onUploadLogo={handleLogoFile}
          onRemoveLogo={() => persist({ ...data, logoImageUrl: null })}
        />
      </Panel>
    </div>
  );
}
