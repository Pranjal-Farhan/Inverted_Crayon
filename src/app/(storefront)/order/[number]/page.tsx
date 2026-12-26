import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { db } from "@/lib/db";
import { formatTaka, toNumber } from "@/lib/money";
import { Button } from "@/components/ui/Button";
import { MetaPurchase } from "@/components/analytics/MetaPixel";
import { isFreshOrder } from "@/lib/meta-events";
import { deliveryEstimateSentence } from "@/lib/delivery-estimate";

export const metadata: Metadata = { title: "Order confirmed" };

type Props = { params: Promise<{ number: string }> };

export default async function OrderConfirmationPage({ params }: Props) {
  const { number } = await params;
  const order = await db.order.findFirst({ where: { number, source: "ONLINE" }, include: { items: true } });
  if (!order) notFound();

  // The Pixel's side of the Purchase is sent only for an order that has just been made (the server reported it when it was
  // placed), not whenever someone opens the page later with the number.
  const justPlaced = isFreshOrder(order.createdAt);
  const zoneLabel = order.shippingZone === "INSIDE_DHAKA" ? "2–3 days · Dhaka" : "3–5 days";

  return (
    <div className="mx-auto my-10 max-w-[640px] border border-line bg-panel p-8">
      <div className="mb-4 grid h-16 w-16 place-items-center rounded-full bg-lime">
        <svg viewBox="0 0 24 24" className="h-[30px] w-[30px]" fill="none" stroke="#0c0c0d" strokeWidth="3">
          <path d="M4 12l6 6L20 5" />
        </svg>
      </div>
      {justPlaced && (
        <MetaPurchase
          orderNumber={order.number}
          value={toNumber(order.total)}
          contents={order.items
            .filter((i) => i.productId)
            .map((i) => ({ id: i.productId as string, quantity: i.qty, itemPrice: toNumber(i.unitPrice) }))}
        />
      )}
      <h1 className="font-impact text-[34px] uppercase">Order placed.</h1>
      <p className="crumb my-1.5">
        Order #{order.number} · a confirmation email is on its way
      </p>

      {order.items.map((item) => (
        <div key={item.id} className="flex justify-between py-1.5 text-sm text-[#ddd]">
          <span>
            {item.productTitleSnapshot} · {item.variantLabelSnapshot}
            {item.isPreorder && <span className="ml-1.5 text-[12px] text-yellow">· preorder</span>}
          </span>
          <span>{formatTaka(toNumber(item.lineTotal))}</span>
        </div>
      ))}
      <div className="mt-2 flex justify-between border-t border-line pt-3">
        <span className="font-impact text-xl">Total ({order.paymentMethod})</span>
        <span className="price text-xl">{formatTaka(toNumber(order.total))}</span>
      </div>

      <p className="mt-4 text-sm text-muted">
        {deliveryEstimateSentence({
          zoneEstimate: zoneLabel,
          isPreorder: order.isPreorder,
          preorderShipMode: order.preorderShipMode,
          hasInStockItems: order.items.some((i) => !i.isPreorder),
        })}
      </p>
      {order.isPreorder && (
        <p className="mt-1 text-sm text-yellow">
          Includes a preorder item — Preorder Now and Our Sales Agent Will Reach Out.{" "}
          {order.preorderShipMode === "split" ? "In-stock items ship first, the preorder follows." : "Your order ships together once the preorder lands."}
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2.5">
        <Button href="/track" size="sm">
          Track order
        </Button>
        <Link href="/account/register" className="ghost inline-flex items-center gap-2.5 border border-line-2 px-5 py-2.5 font-impact text-sm">
          Create account
        </Link>
      </div>
    </div>
  );
}
