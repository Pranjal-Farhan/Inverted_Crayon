"use client";

import Image from "next/image";
import Link from "next/link";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { PlaceholderFrame } from "@/components/ui/PlaceholderFrame";
import { HERO_AUTOPLAY_MS } from "@/lib/hero-defaults";
import type { HeroSlide } from "@/lib/hero-slides";
import { useHeroSlideshow, wrapIndex } from "@/components/storefront/HeroSlideshow";
import { ignoreClickAsNavigation } from "@/lib/navigation-pending";

/** How far (px) a finger or the mouse has to move sideways before it counts as a swipe rather than a tap. */
const DRAG_START_PX = 8;
/** A swipe moves on to the next slide once it has travelled this far (or a fifth of the width, if that is less) … */
const SWIPE_DISTANCE_PX = 60;
/** … or, however short, when it is a quick flick faster than this (px per ms, averaged over the last FLICK_WINDOW_MS). */
const FLICK_SPEED = 0.45;
const FLICK_WINDOW_MS = 100;
/** A finger that has rested this long before lifting is not flicking, whatever it did earlier. */
const FLICK_REST_MS = 80;
/** How long the slide-over takes. The slide stays up a good deal longer than this (HERO_AUTOPLAY_MS). */
const SLIDE_MS = 500;
/** The neighbours of the first slide are only drawn once its picture is in; if it never reports in, after this long anyway. */
const WARM_FALLBACK_MS = 3000;

const IMAGE_SIZES = "(min-width: 960px) 50vw, 100vw";

type Drag = {
  pointerId: number;
  startX: number;
  startY: number;
  /** Where the pointer has been lately (the last FLICK_WINDOW_MS or so), oldest first — its speed on release comes from these. */
  samples: { x: number; time: number }[];
  width: number;
  /** True once it has gone far enough sideways to be a swipe. */
  swiping: boolean;
};

/** Sideways speed (px per ms, negative = towards the left) of the last FLICK_WINDOW_MS of a drag; 0 if the pointer had rested. */
function releaseSpeed(d: Drag, releasedAt: number): number {
  const last = d.samples[d.samples.length - 1];
  if (releasedAt - last.time > FLICK_REST_MS) return 0;
  const first = d.samples[0];
  const span = last.time - first.time;
  return span > 0 ? (last.x - first.x) / span : 0;
}

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", notify);
      return () => list.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

function useTabHidden(): boolean {
  return useSyncExternalStore(
    (notify) => {
      document.addEventListener("visibilitychange", notify);
      return () => document.removeEventListener("visibilitychange", notify);
    },
    () => document.visibilityState === "hidden",
    () => false,
  );
}

/**
 * The homepage hero slideshow: the shop's products (or uploaded pictures) side by side on a strip
 * that loops for ever.
 *  - Customers swipe it with a finger or drag it with the mouse, and the arrows, dots and keyboard
 *    arrow keys work too.
 *  - Clicking or tapping a slide opens that product. (A swipe never counts as a click.)
 *  - It moves on by itself every HERO_AUTOPLAY_MS, and stands still while the pointer is over it, a
 *    finger is on it, something inside it has keyboard focus, the tab is in the background, or the
 *    visitor has asked their device for reduced motion.
 *
 * Only the slide on show and the one on each side are drawn, however many there are, so a long
 * slideshow costs no more than a short one. Which slide is on show lives in <HeroSlideshow>, which
 * the counter beside the headline reads from too.
 */
export function HeroCarousel() {
  const { slides, count, position, active, animate, step, goTo } = useHeroSlideshow();

  const [firstPictureIn, setFirstPictureIn] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [holding, setHolding] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const tabHidden = useTabHidden();

  const drag = useRef<Drag | null>(null);
  const swipedJustNow = useRef(false);
  const sectionRef = useRef<HTMLElement>(null);
  const refocusSlide = useRef(false);

  // The first picture goes first. The slides either side are only drawn (and so only downloaded)
  // once it is in, so they do not compete with it for the connection — and a visitor who starts
  // swiping straight away gets them at once.
  const warm = firstPictureIn || !slides[0]?.imageUrl;
  useEffect(() => {
    const timer = window.setTimeout(() => setFirstPictureIn(true), WARM_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const paused = !warm || hovered || focused || holding || tabHidden || reduceMotion;
  useEffect(() => {
    if (count < 2 || paused) return;
    // One timer per slide, started afresh whenever the slide changes, so a manual move (swipe, dot,
    // arrow) always gets the full time on screen before it moves on again.
    const timer = window.setTimeout(() => step(1), HERO_AUTOPLAY_MS);
    return () => window.clearTimeout(timer);
  }, [count, paused, position, step]);

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (count < 2 || drag.current) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    setFirstPictureIn(true);
    swipedJustNow.current = false;
    drag.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      samples: [{ x: e.clientX, time: e.timeStamp }],
      width: e.currentTarget.clientWidth,
      swiping: false,
    };
    setHolding(true);
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    d.samples.push({ x: e.clientX, time: e.timeStamp });
    while (d.samples.length > 2 && e.timeStamp - d.samples[0].time > FLICK_WINDOW_MS) d.samples.shift();
    if (!d.swiping) {
      // Mostly-sideways movement starts a swipe; mostly-vertical movement is the page scrolling
      // (the browser takes a touch over for that and cancels the pointer — see onPointerCancel).
      if (Math.abs(dx) < DRAG_START_PX || Math.abs(dx) < Math.abs(e.clientY - d.startY)) return;
      d.swiping = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // The pointer already ended; the pointerup/cancel that follows tidies up.
      }
      setDragging(true);
    }
    // Follow the finger, but never further than the neighbour that is drawn there.
    setDragX(Math.max(-d.width, Math.min(d.width, dx)));
  }

  function endDrag(e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    setHolding(false);
    if (!d.swiping) return;

    // The click the browser sends after a mouse drag must not open the product under the pointer.
    swipedJustNow.current = true;
    window.setTimeout(() => {
      swipedJustNow.current = false;
    }, 0);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Already released.
    }

    const distance = e.clientX - d.startX;
    const speed = releaseSpeed(d, e.timeStamp);
    const far = Math.min(SWIPE_DISTANCE_PX, d.width * 0.2);
    let delta = 0;
    if (!cancelled) {
      if (distance <= -far || speed <= -FLICK_SPEED) delta = 1;
      else if (distance >= far || speed >= FLICK_SPEED) delta = -1;
    }
    setDragging(false);
    setDragX(0);
    step(delta); // 0 slides it back into place
  }

  // The slide that has keyboard focus goes inert as soon as it slides out, which would drop the
  // focus on the page. So when the arrow keys were pressed on a slide, focus follows to the slide
  // that takes its place and the arrow keys keep working.
  useEffect(() => {
    if (!refocusSlide.current) return;
    refocusSlide.current = false;
    sectionRef.current?.querySelector<HTMLElement>('[aria-roledescription="slide"]:not([inert]) a')?.focus({ preventScroll: true });
  }, [position]);

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    refocusSlide.current = e.target instanceof Element && e.target.closest('[aria-roledescription="slide"]') !== null;
    step(e.key === "ArrowLeft" ? -1 : 1);
  }

  if (count === 0) return null;

  const offsets = warm && count > 1 ? [-1, 0, 1] : [0];

  return (
    <section
      ref={sectionRef}
      aria-roledescription="carousel"
      aria-label="Hero slideshow"
      className="relative h-full w-full overflow-hidden bg-panel"
      onKeyDown={onKeyDown}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") setHovered(true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") setHovered(false);
      }}
      onFocus={(e) => {
        // Only keyboard focus stops the slideshow — a mouse click on a dot leaves focus on it too.
        if (e.target.matches(":focus-visible")) setFocused(true);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <div
        className={`absolute inset-0 touch-pan-y select-none ${dragging ? "cursor-grabbing" : ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endDrag(e, false)}
        onPointerCancel={(e) => endDrag(e, true)}
        onDragStart={(e) => e.preventDefault()}
      >
        <div
          className="absolute inset-0 will-change-transform"
          style={{
            transform: `translate3d(calc(${-position * 100}% + ${dragX}px), 0, 0)`,
            transition: dragging || !animate || reduceMotion ? "none" : `transform ${SLIDE_MS}ms cubic-bezier(0.22, 0.8, 0.28, 1)`,
          }}
        >
          {offsets.map((offset) => {
            const place = position + offset;
            const index = wrapIndex(place, count);
            const current = offset === 0;
            return (
              <div
                key={place}
                role="group"
                aria-roledescription="slide"
                aria-label={`${index + 1} of ${count}`}
                aria-hidden={current ? undefined : true}
                inert={!current}
                className="absolute inset-y-0 w-full"
                style={{ left: `${place * 100}%` }}
              >
                <SlideContent
                  slide={slides[index]}
                  first={current && !warm}
                  onPictureIn={current && !warm ? () => setFirstPictureIn(true) : undefined}
                  onLinkClick={(e) => {
                    if (!swipedJustNow.current) return;
                    e.preventDefault();
                    ignoreClickAsNavigation(e);
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>

      {count > 1 && (
        <div className="absolute bottom-2 left-1/2 z-[6] flex -translate-x-1/2 items-center">
          {slides.map((slide, i) => (
            <button
              key={slide.key}
              type="button"
              onClick={() => goTo(i)}
              aria-label={`Go to slide ${i + 1}`}
              aria-current={i === active ? "true" : undefined}
              className="group p-[3px]"
            >
              <span
                className={`block h-1.5 rounded-full transition-all ${
                  i === active ? "w-5 bg-lime" : "w-1.5 bg-white/40 group-hover:bg-white/70"
                }`}
              />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function SlideContent({
  slide,
  first,
  onPictureIn,
  onLinkClick,
}: {
  slide: HeroSlide;
  /** The very first slide: its picture is fetched ahead of everything else on the page. */
  first: boolean;
  onPictureIn?: () => void;
  onLinkClick: (e: ReactMouseEvent<HTMLAnchorElement>) => void;
}) {
  const picture = slide.imageUrl ? (
    <Image
      src={slide.imageUrl}
      alt=""
      fill
      sizes={IMAGE_SIZES}
      quality={90}
      loading="eager"
      fetchPriority={first ? "high" : undefined}
      draggable={false}
      onLoad={onPictureIn}
      onError={onPictureIn}
      className="object-cover"
    />
  ) : (
    <PlaceholderFrame
      accentColor={slide.accentColor}
      shape={slide.shape}
      label={slide.title?.toUpperCase()}
      className="h-full w-full"
    />
  );

  const caption = slide.title && (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] bg-gradient-to-t from-ink/90 via-ink/50 to-transparent px-4 pb-8 pt-20 text-left">
      <p className="font-impact line-clamp-2 text-[clamp(20px,2.4vw,30px)] uppercase leading-[0.95] text-paper">{slide.title}</p>
      <p className="font-label mt-1.5 flex flex-wrap items-baseline gap-x-2.5 text-[15px] tracking-[1px]">
        <span className="text-lime">{slide.price}</span>
        {slide.wasPrice && <span className="text-muted-2 line-through">{slide.wasPrice}</span>}
        <span className="text-paper/80">View →</span>
      </p>
    </div>
  );

  if (!slide.href) {
    return (
      <div className="absolute inset-0">
        {picture}
        {caption}
      </div>
    );
  }
  return (
    <Link
      href={slide.href}
      draggable={false}
      onClick={onLinkClick}
      aria-label={slide.title ? `${slide.title}${slide.price ? `, ${slide.price}` : ""}` : undefined}
      className="group absolute inset-0 block outline-none"
    >
      {picture}
      {caption}
      {/* The keyboard-focus ring is a frame drawn over the photo — the browser's own outline would be painted underneath it. */}
      <span aria-hidden="true" className="pointer-events-none absolute inset-1 z-[3] border-2 border-lime opacity-0 group-focus-visible:opacity-100" />
    </Link>
  );
}
