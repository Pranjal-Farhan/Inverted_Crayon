/**
 * The delivery estimate a customer sees after placing an order (the order confirmation page and the public order-status
 * page). An ordinary order is estimated by where it goes — the zone's days, as before. A preorder isn't in stock yet, so
 * it is 2–3 weeks: the whole order when it ships together once the preorder lands (the default), or, when the customer
 * chose to have the available items now and the preorder later, the in-stock items by the zone's days and the preorder
 * items in 2–3 weeks.
 */
export const PREORDER_DELIVERY_ESTIMATE = "2–3 weeks";

export function deliveryEstimateSentence(o: {
  /** The zone's estimate as the page words it, e.g. "2–3 days · Dhaka". */
  zoneEstimate: string;
  isPreorder: boolean;
  preorderShipMode: string | null;
  /** Does the order also hold items that were in stock? (Only then can the preorder ship separately.) */
  hasInStockItems: boolean;
}): string {
  if (!o.isPreorder) return `Estimated delivery ${o.zoneEstimate}.`;
  if (o.preorderShipMode === "split" && o.hasInStockItems) {
    return `Estimated delivery: in-stock items ${o.zoneEstimate}; preorder items ${PREORDER_DELIVERY_ESTIMATE}.`;
  }
  return `Estimated delivery for your preorder: ${PREORDER_DELIVERY_ESTIMATE}.`;
}
