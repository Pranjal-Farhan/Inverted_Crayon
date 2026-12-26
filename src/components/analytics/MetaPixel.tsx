"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { ensureFbq, pageView, resolvePixel, trackMeta, trackMetaPixelOnly } from "@/lib/meta-client";
import type { MetaContent } from "@/lib/meta-events";

const PIXEL_SCRIPT = "https://connect.facebook.net/en_US/fbevents.js";

/**
 * Loads the Meta Pixel (storefront only — never the admin) and counts a page view on every page, including the ones
 * reached by clicking around without a reload. Renders nothing; with no Pixel ID (Meta not set up) it does nothing.
 */
export function MetaPixel({ pixelId }: { pixelId: string | null }) {
  const pathname = usePathname();
  const started = useRef(false);

  useEffect(() => {
    if (!started.current) {
      started.current = true;
      if (pixelId) {
        const fbq = ensureFbq();
        fbq("init", pixelId);
        if (!document.querySelector(`script[src="${PIXEL_SCRIPT}"]`)) {
          const s = document.createElement("script");
          s.async = true;
          s.src = PIXEL_SCRIPT;
          document.head.appendChild(s);
        }
      }
      resolvePixel(pixelId);
    }
    if (pixelId) pageView();
  }, [pixelId, pathname]);

  return null;
}

/** A product page was opened. */
export function MetaViewContent({ productId, title, price }: { productId: string; title: string; price: number }) {
  useEffect(() => {
    trackMeta("ViewContent", { value: price, contentName: title, contents: [{ id: productId, quantity: 1, itemPrice: price }] });
  }, [productId, title, price]);
  return null;
}

/** The "Order placed" page of an order that has just been made: the Pixel's side of the Purchase the server already reported. */
export function MetaPurchase({ orderNumber, value, contents }: { orderNumber: string; value: number; contents: MetaContent[] }) {
  useEffect(() => {
    const key = `ic_meta_purchase_${orderNumber}`;
    try {
      if (window.localStorage.getItem(key)) return; // one purchase per order per browser, however often the page is opened
      window.localStorage.setItem(key, "1");
    } catch {
      // storage unavailable — send it; Meta drops the duplicate by its event id
    }
    trackMetaPixelOnly("Purchase", `purchase-${orderNumber}`, { value, contents, numItems: contents.reduce((n, c) => n + c.quantity, 0) });
  }, [orderNumber, value, contents]);
  return null;
}
