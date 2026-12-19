/**
 * Follow-up questions for a Design Think topic. When a topic scores below 3, the scorer asks one or two
 * short, specific questions that would get the missing details ("Which calendar do you use?"), with a few
 * likely answers to pick from. The person's answers count toward the topic: they are scored with it and
 * sent to the enhancer as part of it, so every doubt is settled in the app, not in the final prompt.
 */
export type FollowUp = { id: string; question: string; options: string[]; answer: string };
export type GeneratedFollowUp = { question: string; options: string[] };

export const MAX_NEW_FOLLOW_UPS = 2;
export const MAX_FOLLOW_UPS = 6;
export const MAX_FOLLOW_UP_OPTIONS = 4;
export const FOLLOW_UP_QUESTION_LIMIT = 200;
export const FOLLOW_UP_OPTION_LIMIT = 60;
export const FOLLOW_UP_ANSWER_LIMIT = 1000;

const text = (value: unknown, limit: number) => (typeof value === "string" ? value.trim().slice(0, limit) : "");
const sameQuestion = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function cleanOptions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const option of value) {
    const o = text(option, FOLLOW_UP_OPTION_LIMIT);
    if (o && !out.some((seen) => sameQuestion(seen, o))) out.push(o);
    if (out.length === MAX_FOLLOW_UP_OPTIONS) break;
  }
  return out;
}

/** Reads stored follow-ups defensively: the column is JSON, so anything malformed is dropped. */
export function parseFollowUps(value: unknown): FollowUp[] {
  if (!Array.isArray(value)) return [];
  const out: FollowUp[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const id = text(r.id, 64);
    const question = text(r.question, FOLLOW_UP_QUESTION_LIMIT);
    if (!id || !question) continue;
    out.push({ id, question, options: cleanOptions(r.options), answer: text(r.answer, FOLLOW_UP_ANSWER_LIMIT) });
    if (out.length === MAX_FOLLOW_UPS) break;
  }
  return out;
}

/** The scorer's raw follow-ups for one topic: trimmed, deduplicated, at most two. */
export function sanitizeGeneratedFollowUps(value: unknown): GeneratedFollowUp[] {
  if (!Array.isArray(value)) return [];
  const out: GeneratedFollowUp[] = [];
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const question = text(r.question, FOLLOW_UP_QUESTION_LIMIT);
    if (!question || out.some((f) => sameQuestion(f.question, question))) continue;
    out.push({ question, options: cleanOptions(r.options) });
    if (out.length === MAX_NEW_FOLLOW_UPS) break;
  }
  return out;
}

/**
 * After a check: answered follow-ups always stay (they are part of the topic now). Open ones stay too,
 * with the same ids, until they are answered, so an answer typed while a check runs still finds its
 * question; the scorer's new questions only fill free places (at most two open, six in all). Once the
 * topic reaches 3/3 the open ones are dropped.
 */
export function mergeFollowUps(
  existing: FollowUp[],
  generated: GeneratedFollowUp[],
  score: number,
  newId: () => string,
): FollowUp[] {
  const answered = existing.filter((f) => f.answer.trim()).slice(0, MAX_FOLLOW_UPS);
  if (score >= 3) return answered;
  const open = existing.filter((f) => !f.answer.trim()).slice(0, MAX_NEW_FOLLOW_UPS);
  const room = Math.min(MAX_NEW_FOLLOW_UPS - open.length, MAX_FOLLOW_UPS - answered.length - open.length);
  const asked = [...answered, ...open];
  const fresh = generated
    .filter((g) => !asked.some((a) => sameQuestion(a.question, g.question)))
    .slice(0, Math.max(0, room))
    .map((g) => ({ id: newId(), question: g.question, options: g.options, answer: "" }));
  return [...answered, ...open, ...fresh];
}

/** The topic's answer with its answered follow-ups appended, as the scorer and the enhancer read it. */
export function withFollowUps(answer: string, followUps: FollowUp[] | undefined): string {
  const lines = (followUps ?? []).filter((f) => f.answer.trim()).map((f) => `${f.question} ${f.answer.trim()}`);
  return [answer.trim(), ...lines].filter(Boolean).join("\n");
}

export const openFollowUpCount = (followUps: FollowUp[] | undefined) => (followUps ?? []).filter((f) => !f.answer.trim()).length;

/** A stable key for what has been answered, so the UI knows when a follow-up answer needs checking. */
export const followUpAnswersKey = (followUps: FollowUp[] | undefined) =>
  (followUps ?? [])
    .filter((f) => f.answer.trim())
    .map((f) => `${f.id}=${f.answer.trim()}`)
    .join("\u0000");
