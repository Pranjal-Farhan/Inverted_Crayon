"use client";

import { useLayoutEffect, useRef, useState, useTransition } from "react";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import {
  MAX_BODY_LENGTH,
  MAX_SUBJECT_LENGTH,
  PLACEHOLDERS,
  SAMPLE_VALUES,
  findUnknownPlaceholders,
  renderTemplate,
  subjectIsEditable,
  type TemplateDef,
} from "@/lib/message-templates";

export type EditorConfig = { body: string; subject: string; enabled: boolean };
type Outcome = { ok: true } | { ok: false; error: string };

/** What the editor calls to save and to reset — each screen passes the server actions it is allowed to use. */
export type EditorActions = {
  save: (input: { key: string; body: string; subject?: string; enabled: boolean }) => Promise<Outcome>;
  reset: (key: string) => Promise<Outcome>;
};

type Field = "body" | "subject";

/**
 * One message, ready to edit: its wording, its subject line (for the order emails, where that can be
 * changed), an on/off switch, buttons that drop in {placeholders}, and a preview made with sample
 * data. Used on the Templates page (always open) and in Content CMS → Order emails (a folded list).
 * Whatever is typed is checked here as well as on the server: a {placeholder} the message doesn't
 * offer would otherwise be sent as literal text.
 */
export function TemplateEditor({
  def,
  initial,
  actions,
  collapsible = false,
}: {
  def: TemplateDef;
  initial: EditorConfig;
  actions: EditorActions;
  collapsible?: boolean;
}) {
  const subjectEditable = subjectIsEditable(def.key);
  const defaultSubject = def.subject ?? def.title;

  const [open, setOpen] = useState(!collapsible);
  const [body, setBody] = useState(initial.body);
  const [subject, setSubject] = useState(initial.subject);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [saved, setSaved] = useState<EditorConfig>(initial);
  const [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [askReset, setAskReset] = useState(false);
  const [pending, startTransition] = useTransition();

  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const lastField = useRef<Field>("body");
  const caret = useRef<{ field: Field; at: number } | null>(null);

  // Put the caret after a just-inserted placeholder once React has committed the new text.
  useLayoutEffect(() => {
    const c = caret.current;
    if (!c) return;
    const el = c.field === "subject" ? subjectRef.current : bodyRef.current;
    if (el) {
      el.focus();
      el.setSelectionRange(c.at, c.at);
    }
    caret.current = null;
  }, [body, subject]);

  const trimmedBody = body.replace(/\r\n/g, "\n").trim();
  const trimmedSubject = subject.replace(/\s+/g, " ").trim();
  const unknown = [...new Set([...findUnknownPlaceholders(body, def.placeholders), ...(subjectEditable ? findUnknownPlaceholders(subject, def.placeholders) : [])])];
  const dirty =
    trimmedBody !== saved.body.trim() || (subjectEditable && trimmedSubject !== saved.subject.trim()) || enabled !== saved.enabled;
  const isDefault = trimmedBody === def.defaultBody && (!subjectEditable || trimmedSubject === defaultSubject);
  const edited = saved.body.trim() !== def.defaultBody || (subjectEditable && saved.subject.trim() !== defaultSubject);
  const emptySubject = subjectEditable && trimmedSubject === "";

  const previewSubject = renderTemplate(subjectEditable ? subject : defaultSubject, SAMPLE_VALUES).replace(/\s+/g, " ").trim();
  const previewBody = renderTemplate(body, SAMPLE_VALUES);

  function insert(name: string) {
    const token = `{${name}}`;
    if (lastField.current === "subject" && subjectEditable) {
      const el = subjectRef.current;
      const start = el?.selectionStart ?? subject.length;
      const end = el?.selectionEnd ?? subject.length;
      caret.current = { field: "subject", at: start + token.length };
      setSubject(subject.slice(0, start) + token + subject.slice(end));
    } else {
      const el = bodyRef.current;
      const start = el?.selectionStart ?? body.length;
      const end = el?.selectionEnd ?? body.length;
      caret.current = { field: "body", at: start + token.length };
      setBody(body.slice(0, start) + token + body.slice(end));
    }
    setStatus(null);
  }

  function save() {
    setStatus(null);
    startTransition(async () => {
      let res: Outcome;
      try {
        res = await actions.save({ key: def.key, body, ...(subjectEditable ? { subject } : {}), enabled });
      } catch {
        res = { ok: false, error: "Couldn't reach the server, so nothing was saved. Check your connection and try again." };
      }
      if (!res.ok) {
        setStatus({ kind: "error", text: res.error });
        return;
      }
      setSaved({ body: trimmedBody, subject: subjectEditable ? trimmedSubject : saved.subject, enabled });
      setBody(trimmedBody);
      if (subjectEditable) setSubject(trimmedSubject);
      setStatus({ kind: "ok", text: "Saved." });
    });
  }

  function reset() {
    setAskReset(false);
    setStatus(null);
    startTransition(async () => {
      let res: Outcome;
      try {
        res = await actions.reset(def.key);
      } catch {
        res = { ok: false, error: "Couldn't reach the server, so nothing was changed. Check your connection and try again." };
      }
      if (!res.ok) {
        setStatus({ kind: "error", text: res.error });
        return;
      }
      setBody(def.defaultBody);
      setSubject(defaultSubject);
      setSaved({ body: def.defaultBody, subject: defaultSubject, enabled: saved.enabled });
      setStatus({ kind: "ok", text: "Back to the default." });
    });
  }

  const idBase = `tpl-${def.key}`;
  return (
    <section id={def.key} className="border border-line bg-panel">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-3.5">
        {collapsible ? (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls={`${idBase}-panel`}
            className="min-w-[14rem] flex-1 text-left"
          >
            <span className="flex flex-wrap items-center gap-2">
              <span className={`inline-block text-[11px] text-muted transition-transform ${open ? "rotate-90" : ""}`} aria-hidden>
                ▶
              </span>
              {def.tag && <span className="font-label bg-lime/[0.16] px-2 py-0.5 text-[11px] tracking-[0.8px] text-lime">{def.tag.toUpperCase()}</span>}
              <h3 className="font-impact text-[17px] uppercase tracking-[0.5px]">{def.title}</h3>
              {edited && <span className="font-label text-[10px] tracking-[1px] text-cyan">EDITED</span>}
              {!enabled && <span className="font-label text-[10px] tracking-[1px] text-yellow">SWITCHED OFF</span>}
            </span>
            <span className="mt-0.5 block pl-5 text-[13px] text-muted">{def.when}</span>
          </button>
        ) : (
          <div className="min-w-[14rem] flex-1">
            <h3 className="font-impact text-[17px] uppercase tracking-[0.5px]">{def.title}</h3>
            <p className="mt-0.5 text-[13px] text-muted">{def.when}</p>
          </div>
        )}
        <label className="flex shrink-0 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => {
              setEnabled(e.target.checked);
              setStatus(null);
            }}
            className="accent-lime"
          />
          Send this message
        </label>
      </div>

      {open && (
        <div id={`${idBase}-panel`} className="px-4 py-3.5">
          {subjectEditable ? (
            <div className="mb-3">
              <label className="font-label mb-1 block text-[12px] tracking-[1.2px] text-muted" htmlFor={`${idBase}-subject`}>
                SUBJECT
              </label>
              <input
                id={`${idBase}-subject`}
                ref={subjectRef}
                value={subject}
                maxLength={MAX_SUBJECT_LENGTH}
                onFocus={() => (lastField.current = "subject")}
                onChange={(e) => {
                  setSubject(e.target.value);
                  setStatus(null);
                }}
                className={`w-full border bg-ink px-3 py-2 text-sm outline-none focus:border-lime ${
                  emptySubject || findUnknownPlaceholders(subject, def.placeholders).length > 0 ? "border-error" : "border-line-2"
                }`}
              />
              {emptySubject && <p className="mt-1 text-[13px] text-error">The subject can&apos;t be empty.</p>}
            </div>
          ) : (
            def.subject && (
              <p className="mb-2.5 text-[13px]">
                <span className="font-label tracking-[1px] text-muted-2">SUBJECT (FIXED) </span>
                <span className="text-[#ddd]">{renderTemplate(def.subject, SAMPLE_VALUES)}</span>
              </p>
            )
          )}

          <label className="font-label mb-1 block text-[12px] tracking-[1.2px] text-muted" htmlFor={`${idBase}-body`}>
            MESSAGE
          </label>
          <textarea
            id={`${idBase}-body`}
            ref={bodyRef}
            value={body}
            onFocus={() => (lastField.current = "body")}
            onChange={(e) => {
              setBody(e.target.value);
              setStatus(null);
            }}
            rows={Math.min(18, Math.max(4, body.split("\n").length + 1))}
            className={`w-full resize-y border bg-ink px-3 py-2.5 font-mono text-[13px] leading-relaxed outline-none focus:border-lime ${
              findUnknownPlaceholders(body, def.placeholders).length > 0 ? "border-error" : "border-line-2"
            }`}
          />
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-2">
            <span>
              {trimmedBody.length} / {MAX_BODY_LENGTH} characters typed
            </span>
          </div>
          {unknown.length > 0 && (
            <p className="mt-1.5 text-[13px] text-error">
              {unknown.map((u) => `{${u}}`).join(", ")} isn&apos;t available in this message — it would be sent as plain text.
            </p>
          )}

          <div className="mt-2.5">
            <span className="font-label text-[12px] tracking-[1.2px] text-muted-2">
              TAP TO INSERT{subjectEditable ? " (INTO THE SUBJECT OR THE MESSAGE — WHICHEVER YOU LAST CLICKED)" : ""}
            </span>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {def.placeholders.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => insert(name)}
                  title={PLACEHOLDERS[name]}
                  className="border border-line-2 px-2 py-0.5 font-mono text-[12px] text-cyan hover:border-cyan"
                >
                  {`{${name}}`}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3.5">
            <span className="font-label text-[12px] tracking-[1.2px] text-muted-2">PREVIEW (SAMPLE DATA)</span>
            <div className="mt-1.5 max-h-[340px] overflow-auto border border-dashed border-line-2 bg-ink/60 px-3 py-2.5 text-[13px] leading-relaxed text-[#ddd]">
              <p className="mb-2 border-b border-line pb-2">
                <span className="font-label tracking-[1px] text-muted-2">SUBJECT </span>
                {previewSubject || "—"}
              </p>
              <pre className="whitespace-pre-wrap font-sans">{previewBody}</pre>
            </div>
          </div>

          <div className="mt-3.5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={save}
              disabled={pending || !dirty || unknown.length > 0 || emptySubject}
              className="btn-primary bg-lime px-4 py-2 font-impact text-sm text-ink disabled:opacity-40"
            >
              {pending ? "Saving…" : "Save"}
            </button>
            {!isDefault && (
              <button type="button" onClick={() => setAskReset(true)} disabled={pending} className="border border-line-2 px-3.5 py-2 text-sm hover:border-lime disabled:opacity-50">
                Reset to default
              </button>
            )}
            {dirty && !status && <span className="text-[13px] text-yellow">Unsaved changes</span>}
            {status && <span role={status.kind === "error" ? "alert" : "status"} className={`text-[13px] ${status.kind === "ok" ? "text-lime" : "text-error"}`}>{status.text}</span>}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={askReset}
        title="Go back to the default wording?"
        confirmLabel="Yes, reset it"
        cancelLabel="No, keep mine"
        busy={pending}
        onCancel={() => setAskReset(false)}
        onConfirm={reset}
      >
        <p>Your edited {subjectEditable ? "subject and message" : "message"} will be lost. The on/off switch stays as it is.</p>
      </ConfirmDialog>
    </section>
  );
}
