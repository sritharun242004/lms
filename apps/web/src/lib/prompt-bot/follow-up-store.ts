import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { mergeFollowUps, parseFollowUps, withSavedAnswer, type FollowUp } from "./follow-ups";
import type { ScoreResult } from "./scoring";

/**
 * Every write to a topic's follow-ups reads the row under a lock (SELECT … FOR UPDATE), so a check that
 * writes new questions and a person saving an answer at the same moment run one after the other and
 * neither overwrites the other.
 */
async function lockedFollowUps(tx: Prisma.TransactionClient, sessionId: string, questionId: string): Promise<FollowUp[] | null> {
  const rows = await tx.$queryRaw<{ follow_ups: unknown }[]>`
    SELECT "follow_ups" FROM "prompt_bot_answers"
    WHERE "session_id" = ${sessionId} AND "question_id" = ${questionId}
    FOR UPDATE`;
  return rows.length ? parseFollowUps(rows[0].follow_ups) : null;
}

/** Saves the person's answer to one follow-up. False when the session or question isn't theirs, or there's nothing to save to. */
export async function saveFollowUpAnswer(
  userId: string,
  sessionId: string,
  questionId: string,
  item: { id: string; answer: string; question?: string; options?: string[] },
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const owned = await tx.promptBotSession.findFirst({ where: { id: sessionId, userId }, select: { id: true } });
    if (!owned) return false;
    const current = await lockedFollowUps(tx, sessionId, questionId);
    const next = current && withSavedAnswer(current, item);
    if (!next) return false;
    await tx.promptBotAnswer.update({ where: { sessionId_questionId: { sessionId, questionId } }, data: { followUps: next } });
    await tx.promptBotSession.update({ where: { id: sessionId }, data: { updatedAt: new Date() } });
    return true;
  });
}

/** Writes a check's new follow-up questions, merged with what is stored at that moment. */
export async function applyScoredFollowUps(sessionId: string, results: ScoreResult[]): Promise<void> {
  await prisma.$transaction(async (tx) => {
    for (const r of results) {
      const current = await lockedFollowUps(tx, sessionId, r.questionId);
      if (current === null) continue;
      const followUps = mergeFollowUps(current, r.followUps ?? [], r.score, randomUUID);
      await tx.promptBotAnswer.update({ where: { sessionId_questionId: { sessionId, questionId: r.questionId } }, data: { followUps } });
    }
  });
}
