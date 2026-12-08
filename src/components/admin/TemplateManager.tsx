"use client";

import { useState } from "react";
import { resetMessageTemplate, saveMessageTemplate } from "@/actions/admin-templates";
import { TemplateEditor, type EditorActions, type EditorConfig } from "@/components/admin/TemplateEditor";
import { TEMPLATES, type TemplateDef, type TemplateKey } from "@/lib/message-templates";

type Config = EditorConfig;

/** The Templates page saves through its own (templates-only) actions. */
const ACTIONS: EditorActions = { save: saveMessageTemplate, reset: resetMessageTemplate };

const GROUPS: { id: string; label: string; blurb: string; match: (t: TemplateDef) => boolean }[] = [
  {
    id: "customer-email",
    label: "Emails to customers",
    blurb: "Sent to the customer's own email address.",
    match: (t) => t.audience === "CUSTOMER",
  },
  {
    id: "brand-email",
    label: "Emails to the brand",
    blurb: "What your team is told. All of these go to your official address.",
    match: (t) => t.audience === "BRAND",
  },
];

export function TemplateManager({
  configs,
  storeEmail,
}: {
  configs: Record<TemplateKey, Config>;
  storeEmail: string;
}) {
  const [groupId, setGroupId] = useState(GROUPS[0].id);
  const group = GROUPS.find((g) => g.id === groupId)!;
  const visible = TEMPLATES.filter(group.match);

  return (
    <div>
      <p className="max-w-[78ch] text-[13px] text-muted">
        Edit what each message says. Who it goes to is fixed, and so is its subject line — except for the order emails
        to customers (placed, shipped, out for delivery, paid, advance, cancelled), whose subject you can change too;
        those are also in Content CMS → Order emails. Write {"{placeholders}"} where a real value should go (order
        number, customer name, a receipt…); tap a placeholder under a message to drop it in, and the preview shows how
        it will read.
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        {GROUPS.map((g) => {
          const count = TEMPLATES.filter(g.match).length;
          return (
            <button
              key={g.id}
              onClick={() => setGroupId(g.id)}
              className={`border px-3.5 py-2 text-sm ${
                groupId === g.id ? "border-lime bg-lime/[0.1] text-lime" : "border-line-2 text-muted hover:text-paper"
              }`}
            >
              {g.label} <span className="text-muted-2">({count})</span>
            </button>
          );
        })}
      </div>

      <p className="mt-3 text-[13px] text-muted">
        {group.blurb}
        {group.id === "brand-email" && (
          <>
            {" "}
            Currently <span className="text-paper">{storeEmail || "not set"}</span> — change it in Settings → Store.
          </>
        )}
      </p>

      <div className="mt-3 flex flex-col gap-4">
        {visible.map((def) => (
          // Keyed by group + message so switching tabs never leaks one card's unsaved text into another.
          <TemplateEditor key={def.key} def={def} initial={configs[def.key]} actions={ACTIONS} />
        ))}
      </div>
    </div>
  );
}
