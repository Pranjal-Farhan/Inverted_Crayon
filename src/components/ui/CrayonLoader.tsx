"use client";

import { useCallback, useState, useSyncExternalStore, type CSSProperties } from "react";
import { CrayonGame } from "@/components/brand/CrayonGame";
import { getScene, getServerScene, subscribeScene, untilSceneShows } from "@/lib/crayon-scene";

type Size = "page" | "inline" | "mini";

/**
 * The shop's loading animation: two crayons, pink and lime, play a game of Criss-Cross on a
 * hand-drawn grid while something loads. There are four prerecorded games with different openings,
 * winners and endings (src/lib/crayon-games.ts); each loading scene starts a random one — never the
 * one before it — and when a game ends before the wait does, another begins (src/lib/crayon-scene.ts).
 *
 *  - "page"   the big one, with "Loading…" underneath (the words become who won).
 *  - "inline" a smaller one for filling a section while it loads (more products, a size guide…).
 *  - "mini"   a board the size of a letter, no words, for the inside of a button.
 *
 * `stage` lays it over the screen instead of in the page: centred below the sticky header, never
 * taking a click. "scrim" also dims the page behind it. (PageLoader and NavigationPending use this.)
 *
 * It fades in only after `showAfterMs`, so a wait that turns out to be short never flashes it up, and
 * its game starts when it appears. A loader that arrives while another one's game is already being
 * watched — the page's own loading state taking over from the "navigating…" overlay — joins that game
 * where it is, at once, instead of fading in again. Server-rendered it is just the words for a screen
 * reader: the browser picks the game once it has mounted, so it can differ from one loading scene to
 * the next.
 */
export function CrayonLoader({
  size = "inline",
  caption = "Loading",
  showAfterMs,
  stage,
  className = "",
}: {
  size?: Size;
  /** The words under the board (and read out by screen readers). Pass null for none. */
  caption?: string | null;
  showAfterMs?: number;
  stage?: "viewport" | "scrim";
  className?: string;
}) {
  // How long this loader waits before it shows. One that arrives while another loader's game is already
  // under way (the page's own loading state taking over from the "navigating…" overlay) shows when that
  // game does — at once if it is already being watched — so there is no second fade-in and no jump.
  const [alreadyShown, delay] = useState(() => {
    const wait = untilSceneShows();
    return [wait === 0, wait ?? showAfterMs ?? (size === "inline" ? 150 : size === "page" ? 100 : 0)] as const;
  })[0];
  const subscribe = useCallback((onChange: () => void) => subscribeScene(onChange, delay), [delay]);
  const scene = useSyncExternalStore(subscribe, getScene, getServerScene);
  const spoken = caption ?? "Loading";

  const board = scene && <CrayonGame key={scene.id} scene={scene} size={size} caption={size === "mini" ? null : caption} />;
  const words = <span className="sr-only">{spoken}…</span>;
  const timing = { "--cg-show": `${delay}ms` } as CSSProperties;

  if (stage) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`cg-stage ${stage === "scrim" ? "cg-stage-scrim" : ""} ${alreadyShown ? "cg-now" : ""} ${className}`}
        style={timing}
      >
        {board}
        {words}
      </div>
    );
  }

  // The tiny one goes inside buttons and sentences, where only inline elements are allowed.
  const Wrapper = size === "mini" ? "span" : "div";
  return (
    <Wrapper
      role="status"
      aria-live="polite"
      className={`${alreadyShown ? "" : "cg-in"} ${size === "mini" ? "inline-block align-middle" : "flex flex-col items-center"} ${className}`}
      style={timing}
    >
      {board}
      {words}
    </Wrapper>
  );
}
