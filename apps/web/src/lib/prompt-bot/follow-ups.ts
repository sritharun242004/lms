/**
 * Follow-up questions for a Design Think topic. When a topic scores below 3, the scorer asks one or two
 * short, specific questions that would get the missing details ("Which calendar do you use?"), with a few
 * likely answers to pick from. The person's answers count toward the topic: they are scored with it and
 * sent to the enhancer as part of it, so every doubt is settled in the app, not in the final prompt.
 */
export type FollowUp = { id: string; question: string; options: string[]; answer: string };
export type GeneratedFollowUp = { question: string; options: string[] };

export const MAX_NEW_FOLLOW_UPS = 2;
export const MAX_FOLLOW_UPS = 8;
export const MAX_FOLLOW_UP_OPTIONS = 4;
export const FOLLOW_UP_QUESTION_LIMIT = 200;
export const FOLLOW_UP_OPTION_LIMIT = 60;
export const FOLLOW_UP_ANSWER_LIMIT = 1000;

const text = (value: unknown, limit: number) => (typeof value === "string" ? value.trim().slice(0, limit) : "");
/** Same question, ignoring case and surrounding spaces. */
export const sameQuestion = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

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
 * After a check: answered follow-ups always stay, in their order (they are part of the topic now). Open
 * ones are replaced by the scorer's new questions (at most two); a question asked again keeps its id, so
 * an answer being typed into it still lands. Once the topic reaches 3/3 the open ones are dropped.
 */
export function mergeFollowUps(
  existing: FollowUp[],
  generated: GeneratedFollowUp[],
  score: number,
  newId: () => string,
): FollowUp[] {
  const answered = existing.filter((f) => f.answer.trim()).slice(0, MAX_FOLLOW_UPS);
  if (score >= 3) return answered;
  const open = existing.filter((f) => !f.answer.trim());
  const room = Math.min(MAX_NEW_FOLLOW_UPS, MAX_FOLLOW_UPS - answered.length);
  const fresh = generated
    .filter((g) => !answered.some((a) => sameQuestion(a.question, g.question)))
    .slice(0, Math.max(0, room))
    .map((g) => {
      const same = open.find((o) => sameQuestion(o.question, g.question));
      return { id: same?.id ?? newId(), question: g.question, options: g.options, answer: "" };
    });
  return [...answered, ...fresh];
}

/**
 * Saves one follow-up answer into a stored list. When a check replaced the question while it was being
 * answered, the answer goes onto the same question if it is still listed, or the question is added back,
 * so no answer is lost. Clearing the answer of a question that is gone changes nothing. Null only when
 * the question can't be placed: no question text came with it, or the topic already holds the most
 * answered questions it can.
 */
export function withSavedAnswer(
  list: FollowUp[],
  item: { id: string; answer: string; question?: string; options?: string[] },
): FollowUp[] | null {
  const answer = item.answer.trim().slice(0, FOLLOW_UP_ANSWER_LIMIT);
  if (list.some((f) => f.id === item.id)) return list.map((f) => (f.id === item.id ? { ...f, answer } : f));
  if (!answer) return list;
  const question = (item.question ?? "").trim().slice(0, FOLLOW_UP_QUESTION_LIMIT);
  if (!question) return null;
  const same = list.find((f) => sameQuestion(f.question, question));
  if (same) return list.map((f) => (f === same ? { ...f, answer } : f));
  // Make room by dropping an open question; a topic full of answered ones takes no more.
  let room = list;
  if (room.length >= MAX_FOLLOW_UPS) {
    const open = room.findIndex((f) => !f.answer.trim());
    if (open === -1) return null;
    room = room.filter((_, i) => i !== open);
  }
  return [...room, { id: item.id, question, options: cleanOptions(item.options), answer }];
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
