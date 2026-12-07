import { buildTimeline, CRAYON_GAMES, type CrayonGame } from "@/lib/crayon-games";

/**
 * Which Criss-Cross game the loading animation is playing right now (see CrayonLoader.tsx). Plain
 * module state, shared by every loader on the page, for three reasons:
 *
 *  - A new loading scene starts a randomly chosen game. The choice is a shuffled deck: every game is
 *    played once before any comes round again, and the same game never plays twice in a row, so
 *    back-to-back waits (the ones people actually notice) always look different.
 *  - While anything is loading, the scene plays its game through and then starts another, until the
 *    wait is over.
 *  - Loaders hand over to each other (the "navigating…" overlay gives way to the page's own loading
 *    state a moment later). They all read the same clock — the scene's — so the new loader joins the
 *    game exactly where the old one was, instead of starting it again.
 *
 * The scene's clock starts when its first loader *appears* (loaders fade in after a short wait, so a
 * quick page switch never flashes one up): `startedAt` is that moment, which for a loader that has
 * only just mounted is still in the future. A scene that is dropped before it ever appeared gives
 * its game back to the deck, so waits nobody saw don't use up the shuffle.
 *
 * Nothing here runs on the server: a loader renders nothing until the browser has picked its game.
 */

export type Scene = {
  id: number;
  game: CrayonGame;
  /** performance.now() when the board starts to be drawn — when it first shows (so, maybe not yet). */
  startedAt: number;
  /** How long the game, its ending and its fade-out take. */
  total: number;
  /** Where its game sits in CRAYON_GAMES, and what had been played before it — to hand the draw back if nobody saw it. */
  index: number;
  previous: number;
};

/**
 * A scene whose last loader went away this recently is still "the same loading scene" for the next one.
 * Loaders that hand over to each other overlap or swap in a single render, so this only has to cover a
 * frame or two of gap — any longer and a click made just after a slow page appeared would flash a
 * loader up, already fully faded in, for a page that is about to load at once.
 */
const CONTINUE_WITHIN_MS = 150;

let current: Scene | null = null;
/** The id of the latest scene that was up long enough to be seen (its loader had started to show when it went). */
let seenSceneId = 0;
let sceneCount = 0;
let mounted = 0;
let advanceTimer: ReturnType<typeof setTimeout> | undefined;
let forgetTimer: ReturnType<typeof setTimeout> | undefined;
let deck: number[] = [];
let lastGame = -1;
const listeners = new Set<() => void>();

const now = () => performance.now();

/** The next game from the shuffled deck, never the one that was just played. */
function drawGame(): number {
  if (deck.length === 0) {
    deck = CRAYON_GAMES.map((_, i) => i);
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    // The next one drawn is the last element: if that is the game that just played, swap it away.
    if (deck.length > 1 && deck[deck.length - 1] === lastGame) [deck[0], deck[deck.length - 1]] = [deck[deck.length - 1], deck[0]];
  }
  return deck.pop() as number;
}

function startScene(holdBackMs: number) {
  const previous = lastGame;
  const index = drawGame();
  lastGame = index;
  const game = CRAYON_GAMES[index];
  current = { id: ++sceneCount, game, startedAt: now() + holdBackMs, total: buildTimeline(game).total, index, previous };
  scheduleAdvance();
  for (const notify of listeners) notify();
}

function scheduleAdvance() {
  clearTimeout(advanceTimer);
  if (!current || mounted === 0) return;
  const remaining = current.total - (now() - current.startedAt);
  advanceTimer = setTimeout(advance, Math.max(0, remaining));
}

function advance() {
  // Someone who has asked for less motion gets one still board that stays put, not a changing one.
  if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  startScene(0);
}

/**
 * Called by useSyncExternalStore when a loader appears; the returned function is called when it goes.
 * `holdBackMs` is how long this loader waits before it shows — if it is the one that starts the
 * scene, the scene's clock starts that much later.
 */
export function subscribeScene(listener: () => void, holdBackMs = 0): () => void {
  listeners.add(listener);
  mounted++;
  clearTimeout(forgetTimer);
  if (!current) startScene(holdBackMs);
  else scheduleAdvance();
  return () => {
    listeners.delete(listener);
    mounted--;
    if (mounted === 0) {
      clearTimeout(advanceTimer);
      if (current && now() >= current.startedAt) seenSceneId = current.id;
      forgetTimer = setTimeout(() => {
        if (mounted !== 0 || !current) return;
        // Went before it ever showed (a page switch quicker than the fade-in delay): put its game
        // back on the deck, as if it had not been drawn.
        if (seenSceneId !== current.id) {
          deck.push(current.index);
          lastGame = current.previous;
        }
        current = null;
      }, CONTINUE_WITHIN_MS);
    }
  };
}

export const getScene = (): Scene | null => current;
export const getServerScene = (): Scene | null => null;

/** How far into its game a scene is, in ms (negative until it first shows). */
export function sceneElapsed(scene: Scene): number {
  return now() - scene.startedAt;
}

/** How long until the scene that is running first shows, in ms (0 if it already has); null if there is none. */
export function untilSceneShows(): number | null {
  return current ? Math.max(0, current.startedAt - now()) : null;
}
