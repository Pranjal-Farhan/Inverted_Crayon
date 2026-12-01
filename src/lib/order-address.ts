/**
 * The "ship to" address of an order as printed on a receipt: two lines, made only from the parts that
 * are filled in. A recorded sale (typed in by hand) usually keeps its whole address as one line and
 * leaves the area, district and postcode empty — joining those blindly printed stray commas and a
 * line that began ", Bangladesh".
 */
export function receiptAddressLines(order: {
  shippingLine1: string;
  shippingArea: string;
  shippingDistrict: string;
  shippingPostcode: string;
  shippingCountry: string;
}): string[] {
  const street = [order.shippingLine1, order.shippingArea].map((s) => s.trim()).filter(Boolean).join(", ");
  const place = [`${order.shippingDistrict} ${order.shippingPostcode}`.trim(), order.shippingCountry.trim()].filter(Boolean).join(", ");
  return [street, place].filter(Boolean);
}
