import "server-only";
import { db } from "@/lib/db";
import { MESSAGE_TEMPLATES_SETTING, type StoredConfig } from "@/lib/messages";
import {
  MAX_BODY_LENGTH,
  MAX_SUBJECT_LENGTH,
  TEMPLATE_BY_KEY,
  findUnknownPlaceholders,
  subjectIsEditable,
  type TemplateKey,
} from "@/lib/message-templates";

/**
 * Saving and resetting an edited message. One place, used by every screen that edits messages —
 * Templates (/admin/templates) and the Order emails section of the Content CMS (/admin/content) —
 * so both write the same record (the `message_templates` setting, see messages.ts) and follow the
 * same rules. The callers do their own sign-in check and refresh their own pages.
 */

type Stored = Partial<Record<TemplateKey, StoredConfig>>;

export type TemplateResult = { ok: true } | { ok: false; error: string };

async function readStored(): Promise<Stored> {
  const row = await db.storeSetting.findUnique({ where: { key: MESSAGE_TEMPLATES_SETTING } });
  return (row?.value ?? {}) as Stored;
}

async function writeStored(value: Stored) {
  await db.storeSetting.upsert({
    where: { key: MESSAGE_TEMPLATES_SETTING },
    update: { value },
    create: { key: MESSAGE_TEMPLATES_SETTING, value },
  });
}

export type TemplateEdit = {
  key: string;
  body: string;
  /** Only for the order emails to customers (subjectIsEditable); leave it out to keep whatever subject is saved. */
  subject?: string;
  enabled: boolean;
};

/**
 * Saves a message's text (and subject, where it can be changed) and its on/off switch. Every
 * {placeholder} has to be one this message offers. Text identical to the default isn't stored as an
 * override, so the message keeps following the default wording if that's ever improved in code.
 */
export async function saveTemplate(input: TemplateEdit): Promise<TemplateResult> {
  const def = TEMPLATE_BY_KEY[input.key as TemplateKey];
  if (!def) return { ok: false, error: "That message doesn't exist." };

  const body = input.body.replace(/\r\n/g, "\n").trim();
  if (!body) {
    return { ok: false, error: "The message can't be empty. Use “Reset to default” to go back to the original, or switch it off." };
  }
  if (body.length > MAX_BODY_LENGTH) {
    return { ok: false, error: `That's ${body.length} characters — the limit is ${MAX_BODY_LENGTH}.` };
  }
  const unknown = findUnknownPlaceholders(body, def.placeholders);
  if (unknown.length > 0) {
    return {
      ok: false,
      error: `${unknown.map((u) => `{${u}}`).join(", ")} isn't available in this message. You can use: ${def.placeholders.map((p) => `{${p}}`).join(" ")}`,
    };
  }

  let subject: string | undefined;
  if (input.subject !== undefined) {
    if (!subjectIsEditable(def.key)) return { ok: false, error: "This message's subject line can't be changed." };
    subject = input.subject.replace(/\s+/g, " ").trim();
    if (!subject) return { ok: false, error: "The subject can't be empty. Use “Reset to default” to go back to the original." };
    if (subject.length > MAX_SUBJECT_LENGTH) return { ok: false, error: `The subject is ${subject.length} characters — the limit is ${MAX_SUBJECT_LENGTH}.` };
    const badInSubject = findUnknownPlaceholders(subject, def.placeholders);
    if (badInSubject.length > 0) {
      return { ok: false, error: `${badInSubject.map((u) => `{${u}}`).join(", ")} isn't available in this message's subject.` };
    }
  }

  const stored = await readStored();
  const keptSubject = subject === undefined ? stored[def.key]?.subject : subject !== (def.subject ?? def.title) ? subject : undefined;
  stored[def.key] = {
    ...(body !== def.defaultBody ? { body } : {}),
    ...(keptSubject ? { subject: keptSubject } : {}),
    enabled: input.enabled,
  };
  await writeStored(stored);
  return { ok: true };
}

/** Throws away the edited wording (message and subject) so the message goes back to its default; its on/off switch is kept. */
export async function resetTemplate(key: string): Promise<TemplateResult> {
  const def = TEMPLATE_BY_KEY[key as TemplateKey];
  if (!def) return { ok: false, error: "That message doesn't exist." };
  const stored = await readStored();
  const current = stored[def.key];
  stored[def.key] = current?.enabled === undefined ? {} : { enabled: current.enabled };
  await writeStored(stored);
  return { ok: true };
}
