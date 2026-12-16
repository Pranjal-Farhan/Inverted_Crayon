import Image from "next/image";
import { Monogram } from "@/components/brand/Monogram";
import { Wordmark } from "@/components/brand/Wordmark";
import { fillReceiptText, receiptTextVars } from "@/lib/receipt-settings";
import type { ReceiptSheetData } from "@/lib/receipt-view";

/**
 * The printable receipt itself. Used by the receipt page (a real order) and by the Content CMS preview (a made-up
 * one), so the preview is never different from what prints. Every word that can be edited comes from `settings`.
 */
export function ReceiptSheet({ data, preview = false }: { data: ReceiptSheetData; /** Drawn inside another page (the editor): the title is not a page heading. */ preview?: boolean }) {
  const { store, settings, logoUrl } = data;
  const L = settings.labels;
  const words = receiptTextVars(store, data.number);
  const questions = fillReceiptText(settings.questions, words);
  const thanks = fillReceiptText(settings.thanks, words);
  const note = fillReceiptText(settings.note, words);
  const preorderNote = fillReceiptText(settings.preorderNote, words);

  return (
    <div className="mx-auto max-w-[680px] border border-ink/15 bg-white p-8 text-ink print:border-0 print:p-0 desktop:p-10" data-receipt-sheet>
      {/* header */}
      <div className="flex items-start justify-between gap-6 border-b border-ink/15 pb-6">
        {settings.logo !== "none" && (
          <div className="flex items-center gap-3">
            {settings.logo === "brand" && logoUrl ? (
              <Image src={logoUrl} alt={store.name} width={200} height={40} priority className="h-10 w-auto max-w-[200px] object-contain" />
            ) : (
              <>
                <Monogram className="h-[40px] w-[56px]" />
                <Wordmark className="text-[15px] leading-[0.9]" stacked={false} />
              </>
            )}
          </div>
        )}
        <div className="ml-auto text-right text-[13px] text-ink/60">
          <div className="font-medium text-ink">{store.name}</div>
          <div>{store.address}</div>
          <div>{store.email}</div>
          <div>{store.phone}</div>
        </div>
      </div>

      {/* title + meta */}
      <div className="mt-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          {preview ? (
            <p className="font-impact text-[28px] uppercase tracking-[0.5px]">{settings.title}</p>
          ) : (
            <h1 className="font-impact text-[28px] uppercase tracking-[0.5px]">{settings.title}</h1>
          )}
          <p className="mt-1 text-[13px] text-ink/60">
            {L.order} #{data.number}
          </p>
        </div>
        <div className="text-right text-[13px]">
          <div>
            <span className="text-ink/50">{L.issued}</span> {data.issuedAt}
          </div>
          <div className="mt-1">
            <span className="text-ink/50">{L.orderStatus}</span>{" "}
            <span className="font-label tracking-[0.6px]">{data.statusLabel}</span>
          </div>
          <div className="mt-1">
            <span className="text-ink/50">{L.payment}</span> <span className="font-label tracking-[0.6px]">{data.paymentLabel}</span>
          </div>
        </div>
      </div>

      {/* billed to / ship to */}
      <div className="mt-6 grid grid-cols-2 gap-6 border-b border-ink/15 pb-6 text-[13px]">
        <div>
          <p className="font-label mb-1.5 tracking-[1px] text-ink/50">{L.billedTo.toUpperCase()}</p>
          <p>{data.customerName}</p>
          <p className="text-ink/70">{data.email}</p>
          <p className="text-ink/70">{data.phone}</p>
        </div>
        <div>
          <p className="font-label mb-1.5 tracking-[1px] text-ink/50">{L.shipTo.toUpperCase()}</p>
          <p>{data.customerName}</p>
          {data.addressLines.map((line) => (
            <p key={line} className="text-ink/70">
              {line}
            </p>
          ))}
          {data.zoneLabel && <p className="text-ink/70">{data.zoneLabel}</p>}
        </div>
      </div>

      {/* items */}
      <table className="mt-6 w-full text-[13px]">
        <thead>
          <tr className="border-b border-ink/20 text-left text-ink/50">
            <th className="font-label pb-2 font-normal tracking-[0.8px]">{L.item}</th>
            <th className="font-label pb-2 font-normal tracking-[0.8px]">{L.variant}</th>
            <th className="font-label pb-2 text-right font-normal tracking-[0.8px]">{L.qty}</th>
            <th className="font-label pb-2 text-right font-normal tracking-[0.8px]">{L.unitPrice}</th>
            <th className="font-label pb-2 text-right font-normal tracking-[0.8px]">{L.lineTotal}</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((item) => (
            <tr key={item.id} className="border-b border-ink/10">
              <td className="py-2.5 pr-3">
                {item.title}
                {item.isPreorder && <span className="ml-1.5 text-[11px] text-ink/50">· preorder</span>}
              </td>
              <td className="py-2.5 pr-3 text-ink/70">{item.variant}</td>
              <td className="py-2.5 text-right">{item.qty}</td>
              <td className="py-2.5 text-right">{item.unitPrice}</td>
              <td className="py-2.5 text-right">{item.lineTotal}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* totals */}
      <div className="mt-4 flex justify-end">
        <div className="w-full max-w-[280px] text-[13px]">
          <div className="flex justify-between py-1">
            <span className="text-ink/60">{L.subtotal}</span>
            <span>{data.subtotal}</span>
          </div>
          {data.coupon && (
            <div className="flex justify-between py-1">
              <span className="text-ink/60">
                {L.coupon}
                {data.coupon.code ? ` · ${data.coupon.code}` : ""}
              </span>
              {/* A free-delivery coupon takes nothing off the items — its effect is the delivery fee line below. */}
              <span>{data.coupon.value}</span>
            </div>
          )}
          <div className="flex justify-between py-1">
            <span className="text-ink/60">{L.deliveryFee}</span>
            <span>{data.deliveryFee}</span>
          </div>
          <div className="mt-1.5 flex justify-between border-t border-ink/20 pt-2">
            <span className="font-impact text-[16px] uppercase">{L.total}</span>
            <span className="font-impact text-[16px]">{data.total}</span>
          </div>
          {data.advance && (
            <div className="flex justify-between py-1">
              <span className="text-ink/60">
                {L.advancePaid}
                {data.advance.dateLabel ? ` · ${data.advance.dateLabel}` : ""}
              </span>
              <span>{data.advance.amount}</span>
            </div>
          )}
          {data.settlement?.kind === "paid" && (
            <div className="flex justify-between py-1 font-medium">
              <span>{L.paidInFull}</span>
              <span>{data.settlement.amount}</span>
            </div>
          )}
          {data.settlement?.kind === "balance" && (
            <div className="flex justify-between py-1 font-medium">
              <span>{L.balanceDue}</span>
              <span>{data.settlement.amount}</span>
            </div>
          )}
          {data.isPreorder && preorderNote && (
            <p className="mt-1.5 border-t border-dashed border-ink/15 pt-1.5 text-ink/70">{preorderNote}</p>
          )}
        </div>
      </div>

      {/* the owner's own note — a return or exchange policy, say */}
      {note && <p className="mt-6 whitespace-pre-line border-t border-ink/10 pt-4 text-[12px] leading-relaxed text-ink/70">{note}</p>}

      {/* footer */}
      {(thanks || questions) && (
        <div className="mt-8 border-t border-ink/15 pt-5 text-center">
          {thanks && <p className="font-scrawl text-lg">{thanks}</p>}
          {questions && <p className="mt-1 text-[12px] text-ink/50">{questions}</p>}
        </div>
      )}
    </div>
  );
}
