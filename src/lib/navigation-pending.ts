/**
 * Whether a page switch has been asked for and not yet happened — the state behind the
 * "navigating…" overlay (src/components/layout/NavigationPending.tsx).
 *
 * Next.js can only show a route's `loading.tsx` once the server has started answering. When the
 * server is slow to answer at all (a cold start, a sleeping database), or when only the query string
 * changes (a filter, a sort, a page number — the page itself stays mounted), nothing on screen changes
 * for a while after a click and the site looks frozen. So the click itself starts this state, right
 * away, and it ends when the address of the page on screen changes.
 *
 * Plain module state, like crayon-scene.ts: set from event handlers, read with useSyncExternalStore.
 */

/** Give up waiting after this long, so a click that turns out not to go anywhere can never leave the overlay up. */
const GIVE_UP_AFTER_MS = 25_000;

const addressOf = (url: URL) => url.pathname + url.search;

let pending = false;
let giveUpTimer: ReturnType<typeof setTimeout> | undefined;
/** The address (path + query) of the page currently on screen, as last reported by NavigationPending. */
let shownAddress: string | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const notify of listeners) notify();
}

/** A page switch has been asked for. */
export function beginNavigation() {
  if (typeof window === "undefined") return;
  clearTimeout(giveUpTimer);
  giveUpTimer = setTimeout(endNavigation, GIVE_UP_AFTER_MS);
  if (!pending) {
    pending = true;
    emit();
  }
}

/** A page switch made from code — `router.push(href)` — starts the same wait; call it just before. A push to the page already on screen changes nothing, so it starts nothing. */
export function beginNavigationTo(href: string) {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(href, window.location.href);
    if (url.origin !== window.location.origin) return;
    if (addressOf(url) === addressOf(new URL(window.location.href))) return;
  } catch {
    return;
  }
  beginNavigation();
}

/** The page switch has happened (or was never going to). */
export function endNavigation() {
  clearTimeout(giveUpTimer);
  if (pending) {
    pending = false;
    emit();
  }
}

/** NavigationPending reports the address on screen after every change of it — which also ends any wait. */
export function reportShownAddress(address: string) {
  shownAddress = address;
  endNavigation();
}

export function subscribePending(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const getPending = () => pending;
export const getServerPending = () => false;

/**
 * Clicks that look like page switches but are not: whoever handles one and decides it should go
 * nowhere (HeroCarousel swallowing the click that ends a swipe) says so here, before the click
 * reaches the document.
 */
const notNavigations = new WeakSet<Event>();
export function ignoreClickAsNavigation(e: Event | { nativeEvent: Event }) {
  notNavigations.add("nativeEvent" in e ? e.nativeEvent : e);
}

/** Start listening: a click on an ordinary link to another page, or Back/Forward, begins a wait. */
export function watchNavigation(): () => void {
  function onClick(e: MouseEvent) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // new tab / window / download
    if (notNavigations.has(e)) return;
    const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
    if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
    if (link.hasAttribute("data-no-nav-indicator")) return; // a link that downloads a file or otherwise leaves the page where it is
    let url: URL;
    try {
      url = new URL(link.href, window.location.href);
    } catch {
      return;
    }
    if (url.origin !== window.location.origin) return; // another site, mailto:, tel:, wa.me…
    if (addressOf(url) === addressOf(new URL(window.location.href))) return; // a jump within the page, or a link to where you already are
    beginNavigation();
  }

  function onPopState() {
    // Back / Forward. A change of the #fragment alone is not a page switch.
    if (shownAddress !== null && addressOf(new URL(window.location.href)) === shownAddress) return;
    beginNavigation();
  }

  document.addEventListener("click", onClick);
  window.addEventListener("popstate", onPopState);
  return () => {
    document.removeEventListener("click", onClick);
    window.removeEventListener("popstate", onPopState);
  };
}
