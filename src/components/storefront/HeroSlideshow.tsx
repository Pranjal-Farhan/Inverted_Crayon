"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { HeroSlide } from "@/lib/hero-slides";

/** n modulo m that stays in 0…m-1 for negative n too, so slide numbers wrap around in both directions. */
export function wrapIndex(n: number, m: number): number {
  return m > 0 ? ((n % m) + m) % m : 0;
}

type HeroSlideshowState = {
  slides: HeroSlide[];
  count: number;
  /**
   * Where the slideshow is, as a place on an endless strip: it goes up by one for each slide that
   * slides past and is never wrapped, so the carousel can keep sliding the same way for ever.
   * `active` is the slide that place shows.
   */
  position: number;
  active: number;
  /** False after a long jump (a dot far away): the strip cuts straight there rather than racing past slides that are not drawn. */
  animate: boolean;
  /** Move on (1) or back (-1) by that many slides. */
  step: (delta: number) => void;
  /** Go to a particular slide, the short way round. */
  goTo: (index: number) => void;
};

const NOOP = () => {};
const EMPTY: HeroSlideshowState = { slides: [], count: 0, position: 0, active: 0, animate: true, step: NOOP, goTo: NOOP };

const HeroSlideshowContext = createContext<HeroSlideshowState>(EMPTY);

export function useHeroSlideshow(): HeroSlideshowState {
  return useContext(HeroSlideshowContext);
}

/**
 * Holds which slide the homepage hero is on, so the carousel (the pictures) and the counter next to
 * the "Shop now" button (a number with arrows) always agree and either one can move it.
 * It draws nothing itself; the hero's markup goes inside it as children.
 */
export function HeroSlideshow({ slides, children }: { slides: HeroSlide[]; children: ReactNode }) {
  const count = slides.length;
  const [place, setPlace] = useState({ position: 0, animate: true });

  const step = useCallback(
    (delta: number) => {
      if (count < 2) return;
      setPlace((p) => ({ position: p.position + delta, animate: true }));
    },
    [count],
  );

  const goTo = useCallback(
    (index: number) => {
      if (count < 2) return;
      setPlace((p) => {
        let delta = wrapIndex(index, count) - wrapIndex(p.position, count);
        if (delta > count / 2) delta -= count;
        else if (delta < -count / 2) delta += count;
        if (delta === 0) return p;
        return { position: p.position + delta, animate: Math.abs(delta) === 1 };
      });
    },
    [count],
  );

  const value = useMemo<HeroSlideshowState>(
    () => ({ slides, count, position: place.position, active: wrapIndex(place.position, count), animate: place.animate, step, goTo }),
    [slides, count, place, step, goTo],
  );

  return <HeroSlideshowContext.Provider value={value}>{children}</HeroSlideshowContext.Provider>;
}

function Chevron({ direction }: { direction: "left" | "right" }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="square" aria-hidden="true">
      <path d={direction === "left" ? "M15 5 8 12l7 7" : "M9 5l7 7-7 7"} />
    </svg>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The "03 ———— 12" under the Shop now button: which slide the hero is on out of how many, with arrows
 * to go back and forward. (It used to be a fixed "01 — 02 — 03" drawing that did nothing.)
 * Hidden when the hero has only one slide.
 */
export function HeroSlideCounter({ className = "" }: { className?: string }) {
  const { count, active, step } = useHeroSlideshow();
  if (count < 2) return null;

  const arrow =
    "grid h-9 w-9 shrink-0 place-items-center border border-line-2 text-paper transition-colors hover:border-lime hover:text-lime";

  return (
    <div role="group" aria-label="Hero slideshow controls" className={`flex items-center gap-3 font-label text-lg tracking-[2px] text-muted-2 ${className}`}>
      <button type="button" onClick={() => step(-1)} aria-label="Previous slide" className={arrow}>
        <Chevron direction="left" />
      </button>
      <span className="tabular-nums text-lime">{pad(active + 1)}</span>
      <span aria-hidden="true" className="relative h-0.5 w-16 bg-line-2 desktop:w-24">
        <span
          className="absolute inset-y-0 left-0 bg-lime transition-[width] duration-500 ease-out"
          style={{ width: `${((active + 1) / count) * 100}%` }}
        />
      </span>
      <span className="tabular-nums">{pad(count)}</span>
      <button type="button" onClick={() => step(1)} aria-label="Next slide" className={arrow}>
        <Chevron direction="right" />
      </button>
    </div>
  );
}
