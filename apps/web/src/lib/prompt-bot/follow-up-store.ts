import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { mergeFollowUps, parseFollowUps, withSavedAnswer } from "./follow-ups";
import { shouldApplyRevision, type ScoreResult } from "./scoring";

/**
 * Writes to a prompt's answers take their locks in one order, the session row first, then its answer rows
 * by question id, so a check and an answer saved at the same moment run one after the other: neither
 * overwrites the other, and two writers can never wait on each other.
 */

/** Saves the person's answer to one follow-up. "missing" when the session or question isn't theirs; "full" when it can't be placed. */
export async function saveFollowUpAnswer(
  userId: string,
  sessionId: string,
  questionId: string,
  item: { id: string; answer: string; question?: string; options?: string[] },
): Promise<"saved" | "missing" | "full"> {
  return prisma.$transaction(async (tx) => {
    const session = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "prompt_bot_sessions" WHERE "id" = ${sessionId} AND "user_id" = ${userId} FOR UPDATE`;
    if (!session.length) return "missing";
    const rows = await tx.$queryRaw<{ follow_ups: unknown }[]>`
      SELECT "follow_ups" FROM "prompt_bot_answers"
      WHERE "session_id" = ${sessionId} AND "question_id" = ${questionId} FOR UPDATE`;
    if (!rows.length) return "missing";
    const next = withSavedAnswer(parseFollowUps(rows[0].follow_ups), item);
    if (!next) return "full";
    await tx.promptBotAnswer.update({ where: { sessionId_questionId: { sessionId, questionId } }, data: { followUps: next } });
    await tx.promptBotSession.update({ where: { id: sessionId }, data: { updatedAt: new Date() } });
    return "saved";
  });
}

/**
 * Applies one check in a single transaction: scores, follow-up questions (merged with what is stored at
 * that moment) and the new revision. False, with nothing written, when a newer check got there first.
 */
export async function applyCheck(
  sessionId: string,
  userId: string,
  results: ScoreResult[],
  scoredAt: Date,
  revision: number,
): Promise<boolean> {
  return prisma.$transaction(
    async (tx) => {
      const session = await tx.$queryRaw<{ score_revision: number }[]>`
        SELECT "score_revision" FROM "prompt_bot_sessions" WHERE "id" = ${sessionId} AND "user_id" = ${userId} FOR UPDATE`;
      if (!session.length || !shouldApplyRevision(revision, session[0].score_revision)) return false;
      const ids = [...new Set(results.map((r) => r.questionId))].sort();
      const rows = ids.length
        ? await tx.$queryRaw<{ question_id: string; follow_ups: unknown }[]>`
            SELECT "question_id", "follow_ups" FROM "prompt_bot_answers"
            WHERE "session_id" = ${sessionId} AND "question_id" = ANY(${ids}) ORDER BY "question_id" FOR UPDATE`
        : [];
      const stored = new Map(rows.map((r) => [r.question_id, parseFollowUps(r.follow_ups)]));
      for (const r of results) {
        const current = stored.get(r.questionId);
        if (!current) continue;
        await tx.promptBotAnswer.update({
          where: { sessionId_questionId: { sessionId, questionId: r.questionId } },
          data: { score: r.score, reason: r.reason, scoredAt, followUps: mergeFollowUps(current, r.followUps ?? [], r.score, randomUUID) },
        });
      }
      await tx.promptBotSession.update({ where: { id: sessionId }, data: { scoreRevision: revision } });
      return true;
    },
    { timeout: 15_000 },
  );
}
