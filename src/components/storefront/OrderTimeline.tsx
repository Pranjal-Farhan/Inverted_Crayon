import { CUSTOMER_STATUS_MESSAGE } from "@/lib/order-status";
import { ORDER_STAGES, stageIndex, stageOfStatus, type PaymentView } from "@/lib/order-stages";

/**
 * Where an order is: Placed -> Shipped -> Out for delivery -> Paid, with what has been paid under it
 * (an advance, the balance still due on delivery). Used by the customer's pages and by the admin's
 * order page; an order that ended as cancelled, refunded or returned shows just that.
 */
export function OrderTimeline({ status, payment }: { status: string; payment?: PaymentView | null }) {
  const stage = stageOfStatus(status);
  const message = CUSTOMER_STATUS_MESSAGE[status as keyof typeof CUSTOMER_STATUS_MESSAGE];

  if (!stage) {
    return (
      <div>
        <p className="font-label text-sm tracking-[1px] text-error">{message ?? `This order was ${status.toLowerCase()}.`}</p>
        {payment?.line && <p className="mt-2 text-[13px] text-muted">{payment.line}</p>}
      </div>
    );
  }

  const currentIndex = stageIndex(stage);
  return (
    <div>
      {message && <p className="font-label mb-3.5 text-sm tracking-[0.5px] text-paper">{message}</p>}
      <ol className="flex gap-0">
        {ORDER_STAGES.map((s, i) => {
          const done = currentIndex >= i;
          return (
            <li key={s.key} className="relative flex-1 text-center text-[12px] text-muted" aria-current={i === currentIndex ? "step" : undefined}>
              {i > 0 && <div className={`absolute left-[-50%] top-[9px] h-0.5 w-full ${done ? "bg-lime" : "bg-line-2"}`} />}
              <div className={`relative z-[1] mx-auto mb-1.5 h-[18px] w-[18px] rounded-full ${done ? "bg-lime" : "bg-line-2"}`} />
              <span className={done ? "text-paper" : ""}>{s.label}</span>
            </li>
          );
        })}
      </ol>
      {payment?.line && (
        <p className="mt-4 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted">
          {payment.chip && <span className="font-label inline-block bg-lime px-2 py-0.5 text-[11px] tracking-[0.8px] text-ink">{payment.chip.toUpperCase()}</span>}
          <span>{payment.line}</span>
        </p>
      )}
    </div>
  );
}
