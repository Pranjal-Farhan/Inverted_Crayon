"use client";

import { useState, useTransition } from "react";
import { saveStoreInfo, saveChatWidgetSettings, saveDeliveryFees, checkMetaSetup } from "@/actions/admin-settings";
import { Panel } from "@/components/admin/Panel";
import { StaffManager } from "@/components/admin/StaffManager";
import { TwoFactorSetup } from "@/components/admin/TwoFactorSetup";
import { ChangePasswordForm } from "@/components/admin/ChangePasswordForm";
import type { ChatWidgetSettings, StoreInfo } from "@/lib/store-settings";
import type { MetaSetupStatus } from "@/lib/meta-capi";

const TABS = ["Store", "Delivery", "Meta ads", "Roles", "Security", "Chat"] as const;

export function SettingsView({
  storeInfo: initialInfo,
  chatWidget: initialChatWidget,
  deliveryFees: initialFees,
  staff,
  selfId,
  twoFactorEnabled,
  meta,
}: {
  storeInfo: StoreInfo;
  chatWidget: ChatWidgetSettings;
  /** The store's standard delivery fee per area, in taka. */
  deliveryFees: { insideDhaka: number; outsideDhaka: number };
  staff: { id: string; email: string; name: string; role: "ADMIN" | "STAFF" }[];
  selfId: string;
  twoFactorEnabled: boolean;
  /** What this deployment can see of the Meta Pixel / Conversions API settings (never the token itself). */
  meta: MetaSetupStatus;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Store");
  const [info, setInfo] = useState(initialInfo);
  const [chatWidget, setChatWidget] = useState(initialChatWidget);
  const [fees, setFees] = useState({ insideDhaka: String(initialFees.insideDhaka), outsideDhaka: String(initialFees.outsideDhaka) });
  const [feeError, setFeeError] = useState("");
  const [pending, startTransition] = useTransition();
  const [saved, setSaved] = useState(false);
  const [metaCheck, setMetaCheck] = useState<{ ok: boolean; message: string } | null>(null);

  function flashSaved() {
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div>
      <div className="mb-3.5 flex flex-wrap gap-3.5 font-label text-sm tracking-[1px] text-muted">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)} className={tab === t ? "text-lime" : "hover:text-paper"}>
            {t}
          </button>
        ))}
      </div>

      {tab === "Delivery" && (
        <Panel title="Delivery fee">
          <p className="mb-3 max-w-[78ch] text-[13px] text-muted">
            What a customer pays for delivery when they place an order. They pick Inside Dhaka or Outside Dhaka at checkout,
            the fee is added to the order total, and it shows on the receipt as the <strong className="text-paper">Delivery fee</strong>.
          </p>
          <div className="grid max-w-[560px] grid-cols-1 gap-2.5 sm:grid-cols-2">
            {(
              [
                ["insideDhaka", "Inside Dhaka (৳)"],
                ["outsideDhaka", "Outside Dhaka (৳)"],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <label htmlFor={`fee-${key}`} className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">
                  {label}
                </label>
                <input
                  id={`fee-${key}`}
                  name={`fee-${key}`}
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  value={fees[key]}
                  onChange={(e) => {
                    setFees((f) => ({ ...f, [key]: e.target.value }));
                    setFeeError("");
                  }}
                  className="w-full border border-line-2 bg-ink px-2.5 py-1.5 text-sm"
                />
              </div>
            ))}
          </div>
          <ul className="mt-3 max-w-[78ch] list-disc space-y-1 pl-5 text-[12px] text-muted-2">
            <li>Enter 0 for free delivery in that area.</li>
            <li>
              A product with its own delivery fee (Products → edit → Delivery fee) keeps it; when a bag has several, the highest one applies. This
              is the fee for everything else.
            </li>
            <li>Orders already placed keep the fee they were charged. A free-delivery coupon still waives the fee.</li>
          </ul>
          {feeError && (
            <p role="alert" className="mt-3 text-[13px] text-error">
              {feeError}
            </p>
          )}
          <SaveBtn
            pending={pending}
            saved={saved}
            onClick={() =>
              startTransition(async () => {
                const r = await saveDeliveryFees(fees);
                if (!r.ok) return setFeeError(r.error);
                setFeeError("");
                flashSaved();
              })
            }
          />
        </Panel>
      )}

      {tab === "Roles" && <StaffManager users={staff} selfId={selfId} />}

      {tab === "Security" && (
        <>
          <TwoFactorSetup enabled={twoFactorEnabled} />
          <ChangePasswordForm />
        </>
      )}

      {tab === "Meta ads" && (
        <Panel title="Meta ads (Pixel + Conversions API)">
          <p className="mb-3 max-w-[78ch] text-[13px] text-muted">
            What this live site can see of the Meta setup. The values are not typed here: they are two settings in Vercel
            (project → Settings → Environment Variables → Production), and they only take effect after a redeploy.
          </p>
          <ul className="mb-3.5 flex max-w-[78ch] flex-col gap-2 text-sm">
            <li className="flex gap-2">
              <span className={meta.pixelId ? "text-lime" : "text-error"} aria-hidden>{meta.pixelId ? "✓" : "✗"}</span>
              <span>
                <strong>Pixel / Dataset ID</strong> (<code>META_PIXEL_ID</code>):{" "}
                {meta.pixelId ? <code>{meta.pixelId}</code> : meta.pixelIdProblem ?? "not set"}
              </span>
            </li>
            <li className="flex gap-2">
              <span className={meta.tokenSet ? "text-lime" : "text-error"} aria-hidden>{meta.tokenSet ? "✓" : "✗"}</span>
              <span>
                <strong>Access token</strong> (<code>META_CAPI_ACCESS_TOKEN</code>): {meta.tokenSet ? "set (hidden)" : "not set"}
              </span>
            </li>
            <li className="flex gap-2">
              <span className="text-muted-2" aria-hidden>•</span>
              <span>
                <strong>Test event code</strong> (<code>META_CAPI_TEST_EVENT_CODE</code>):{" "}
                {meta.testEventCode ? "set — server events go to Events Manager → Test events only. Remove it once you have checked." : "not set — events are live"}
              </span>
            </li>
          </ul>
          <p className={`mb-3.5 max-w-[78ch] text-[13px] ${meta.ready ? "text-lime" : "text-muted"}`} role="status">
            {meta.ready
              ? "Meta tracking is ON for this deployment: shoppers' browsers load the Pixel and website orders are reported from the server."
              : "Meta tracking is OFF for this deployment: nothing is loaded or sent. It needs both values above, and a redeploy after adding them."}
          </p>
          <button
            type="button"
            disabled={!meta.ready || pending}
            onClick={() => {
              setMetaCheck(null);
              startTransition(async () => setMetaCheck(await checkMetaSetup()));
            }}
            className="btn-primary bg-lime px-4 py-2 font-impact text-sm text-ink disabled:opacity-50"
          >
            {pending ? "Checking…" : "Send a test event to Meta"}
          </button>
          {metaCheck && (
            <p role={metaCheck.ok ? "status" : "alert"} className={`mt-3 max-w-[78ch] text-[13px] ${metaCheck.ok ? "text-lime" : "text-error"}`}>
              {metaCheck.message}
            </p>
          )}
          <p className="mt-4 max-w-[78ch] text-[12px] text-muted-2">
            In Events Manager the <em>Websites</em> list stays empty until the Pixel has loaded on your shop at least once —
            you don&apos;t add the site by hand. After a redeploy, open the shop in a normal browser tab and give Meta up to 30 minutes to show the
            first events (the Test events tab is instant). An ad blocker in your own browser will hide the Pixel from you.
          </p>
        </Panel>
      )}

      {tab === "Chat" && (
        <Panel title="Chat bubble">
          <label className="mb-3 flex items-center gap-1.5 text-sm">
            <input
              type="checkbox"
              checked={chatWidget.enabled}
              onChange={(e) => setChatWidget((c) => ({ ...c, enabled: e.target.checked }))}
            />
            Show the chat bubble on the storefront
          </label>
          <p className="mb-3 text-[12px] text-muted">
            The bubble only shows a button for whichever of these is filled in — leave one blank to offer just the
            other.
          </p>
          <div className="grid grid-cols-1 gap-2.5 desktop:grid-cols-2">
            <div>
              <label className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">WhatsApp number</label>
              <input
                value={chatWidget.whatsappNumber}
                onChange={(e) => setChatWidget((c) => ({ ...c, whatsappNumber: e.target.value }))}
                placeholder="+880 1XXX-XXXXXX"
                className="w-full border border-line-2 bg-ink px-2.5 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">
                Messenger page username or ID
              </label>
              <input
                value={chatWidget.messengerUsername}
                onChange={(e) => setChatWidget((c) => ({ ...c, messengerUsername: e.target.value }))}
                placeholder="invertedcrayon"
                className="w-full border border-line-2 bg-ink px-2.5 py-1.5 text-sm"
              />
            </div>
          </div>
          <div className="mt-2.5">
            <label className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">
              WhatsApp prefilled message
            </label>
            <input
              value={chatWidget.whatsappMessage}
              onChange={(e) => setChatWidget((c) => ({ ...c, whatsappMessage: e.target.value }))}
              className="w-full border border-line-2 bg-ink px-2.5 py-1.5 text-sm"
            />
          </div>
          <SaveBtn
            pending={pending}
            saved={saved}
            onClick={() => startTransition(async () => { await saveChatWidgetSettings(chatWidget); flashSaved(); })}
          />
        </Panel>
      )}

      {tab === "Store" && (
        <Panel title="Store info">
          {(["name", "email", "phone", "address"] as const).map((key) => (
            <div key={key} className="mb-2.5">
              <label className="font-label mb-1 block text-[12px] tracking-[1px] text-muted">{key}</label>
              <input
                value={info[key]}
                onChange={(e) => setInfo((i) => ({ ...i, [key]: e.target.value }))}
                className="w-full border border-line-2 bg-ink px-2.5 py-1.5 text-sm"
              />
              {key === "email" && (
                <p className="mt-1 text-[12px] text-muted-2">
                  Use your official mailbox. It&apos;s where your team&apos;s notifications go — new orders, contact
                  messages, return and cancellation requests and so on (edit what they say under Templates) — and
                  where customers&apos; replies to the site&apos;s emails land. Sending is set up on the Emails page.
                </p>
              )}
            </div>
          ))}
          <SaveBtn
            pending={pending}
            saved={saved}
            onClick={() => startTransition(async () => { await saveStoreInfo(info); flashSaved(); })}
          />
        </Panel>
      )}
    </div>
  );
}

function SaveBtn({ pending, saved, onClick }: { pending: boolean; saved: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} disabled={pending} className="btn-primary mt-3 bg-lime px-4 py-2 font-impact text-sm text-ink disabled:opacity-50">
      {pending ? "Saving…" : saved ? "Saved ✓" : "Save"}
    </button>
  );
}
