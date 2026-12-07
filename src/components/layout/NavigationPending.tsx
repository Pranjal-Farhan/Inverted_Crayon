"use client";

import { Suspense, useEffect, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { CrayonLoader } from "@/components/ui/CrayonLoader";
import { getPending, getServerPending, reportShownAddress, subscribePending, watchNavigation } from "@/lib/navigation-pending";

/** How long a page switch has to be pending before the overlay shows — most switches are quicker than this and never see it. */
const SHOW_AFTER_MS = 100;

/**
 * The shop's answer to a click that seems to do nothing. Put in a layout once: from the moment a link
 * to another page is clicked (or Back/Forward is pressed, or code calls beginNavigation()), and for as
 * long as the page on screen has not changed, the crayon game plays over a dimmed page. It never
 * takes a click itself, so the page underneath — and the browser's own controls — stay usable, and
 * if the visitor clicks something else the wait simply carries on to wherever they end up.
 *
 * When the next page starts to appear its own loading state (PageLoader) takes over and carries on
 * the same game from the same spot — see crayon-scene.ts.
 */
export function NavigationPending() {
  // useSearchParams() needs a Suspense boundary around it in a statically rendered layout.
  return (
    <Suspense fallback={null}>
      <Watcher />
    </Suspense>
  );
}

function Watcher() {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const pending = useSyncExternalStore(subscribePending, getPending, getServerPending);

  useEffect(() => watchNavigation(), []);
  // The address on screen has changed (or this is the first render): whatever was being waited for is here.
  useEffect(() => {
    reportShownAddress(pathname + (query ? `?${query}` : ""));
  }, [pathname, query]);

  if (!pending) return null;
  return <CrayonLoader size="page" stage="scrim" showAfterMs={SHOW_AFTER_MS} />;
}
