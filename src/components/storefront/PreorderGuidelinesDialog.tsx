"use client";

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { Crown } from "@/components/brand/Crown";
import type { PreorderGuidelinesData } from "@/lib/footer-defaults";

/**
 * The pop-up behind the "Preorder guidelines" button on a product page: the guidelines the admin
 * wrote (Admin → Footer → Preorder guidelines), numbered, in a box that scrolls if they run long.
 *
 * It's a real dialog: it takes focus when it opens and gives it back to the button when it closes,
 * Tab stays inside it, Escape / the ✕ / "Got it" / a click outside all close it, and the page
 * behind doesn't scroll while it's open.
 */
export function PreorderGuidelinesDialog({
  open,
  data,
  onClose,
}: {
  open: boolean;
  data: PreorderGuidelinesData;
  onClose: () => void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  // The latest onClose, so the effect below doesn't restart (and steal focus) when the parent re-renders.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>("button, [href], input, textarea, select, [tabindex]:not([tabindex='-1'])");
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      opener?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className="overlay-fade-in fixed inset-0 z-[300] grid place-items-center bg-black/75 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-[85vh] w-full max-w-[520px] flex-col border border-yellow/60 bg-panel"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 pb-3.5 pt-4.5">
          <h2 id={titleId} className="flex items-center gap-2.5 font-impact text-xl uppercase leading-tight">
            <Crown className="h-[20px] w-[22px] shrink-0 text-yellow" />
            {data.title}
          </h2>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className="px-1 text-xl leading-none text-muted hover:text-paper">
            ✕
          </button>
        </div>

        <ol className="flex flex-col gap-5 overflow-y-auto px-5 py-5">
          {data.items.map((item, i) => (
            <li key={i} className="flex gap-3.5">
              <span className="font-impact text-lg leading-[1.15] text-yellow">{String(i + 1).padStart(2, "0")}</span>
              <div className="min-w-0">
                {item.heading && <h3 className="font-label text-[17px] leading-tight tracking-[1px]">{item.heading}</h3>}
                <p className="whitespace-pre-line break-words text-sm leading-relaxed text-paper/85">{item.text}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="border-t border-line px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="w-full border border-line-2 px-4 py-2.5 font-impact text-base tracking-[0.6px] hover:border-lime hover:text-lime"
          >
            Got it
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
