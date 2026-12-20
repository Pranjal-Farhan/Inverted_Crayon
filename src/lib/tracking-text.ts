/**
 * The courier and tracking reference of an order as one short piece of text, from whichever parts exist (both are
 * optional — an order can be Shipped without either). Empty string when there are none. `prefix` goes before the courier,
 * e.g. "Courier: ".
 */
export function trackingText(courier: string | null | undefined, ref: string | null | undefined, prefix = ""): string {
  const c = courier?.trim();
  const r = ref?.trim();
  return [c ? `${prefix}${c}` : null, r ? `ref ${r}` : null].filter(Boolean).join(" · ");
}
