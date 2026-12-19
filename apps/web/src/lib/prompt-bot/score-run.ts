import type { Prisma } from "@prisma/client";
import { scoreQuestions } from "@/lib/ai/claude";
import { consumeAiUsage } from "@/lib/ai/usage";
import { buildScoringText, type PromptQuestionContext } from "./instructions";
import { shouldApplyRevision, type ScoreResult } from "./scoring";
import { withFollowUps, type FollowUp } from "./follow-ups";

/** `followUps` exists only on Prompt Bot answers; the Skills Builder never asks follow-ups. */
export type AnswerView = { questionId: string; answer: string; score: number; reason: string | null; notRelevant: boolean; followUps?: FollowUp[] };
type QuestionRef = { id: string; text: string; guidance: string };

export function toAnswerView(a: AnswerView): AnswerView {
  const view: AnswerView = { questionId: a.questionId, answer: a.answer, score: a.score, reason: a.reason, notRelevant: a.notRelevant };
  return a.followUps ? { ...view, followUps: a.followUps } : view;
}

/** Pairs every active question with its stored answer (empty and unscored when there is none); answered follow-ups count as part of it. */
export function buildQuestionContext(questions: QuestionRef[], answers: AnswerView[]): PromptQuestionContext[] {
  const byId = new Map(answers.map((a) => [a.questionId, a]));
  return questions.map((q) => {
    const a = byId.get(q.id);
    return { id: q.id, text: q.text, guidance: q.guidance, answer: withFollowUps(a?.answer ?? "", a?.followUps), score: a?.score ?? 0, notRelevant: a?.notRelevant ?? false };
  });
}

/**
 * The one scoring flow shared by the enhancer and the Skills Builder: meter usage, score the relevant
 * questions, and apply the results only if `revision` is not stale. Owners supply their own storage.
 */
export async function scoreAndApply(args: {
  userId: string;
  revision: number;
  /** The "prompt" the scorer reads before the answers: the base prompt, or a skill's purpose. */
  scoringBase: string;
  questions: QuestionRef[];
  answers: AnswerView[];
  ensureRows: () => Promise<void>;
  readRevision: () => Promise<number | null>;
  /** Writes for the results plus the new revision, run in one transaction (when `apply` isn't given). */
  applyOps?: (results: ScoreResult[], scoredAt: Date, revision: number) => Prisma.PrismaPromise<unknown>[];
  transaction?: (ops: Prisma.PrismaPromise<unknown>[]) => Promise<unknown>;
  /**
   * Instead of applyOps/transaction: checks the revision and writes everything in one transaction of its
   * own. False when a newer check got there first (Prompt Bot, whose follow-ups need a locked merge).
   */
  apply?: (results: ScoreResult[], scoredAt: Date, revision: number) => Promise<boolean>;
  reload: () => Promise<AnswerView[]>;
  /** Ask follow-up questions for topics under 3/3 (Prompt Bot). */
  followUps?: boolean;
}) {
  await args.ensureRows();
  const context = buildQuestionContext(args.questions, args.answers);
  const relevantQuestions = context.filter((q) => !q.notRelevant);

  await consumeAiUsage(args.userId, "score");
  const results = await scoreQuestions(buildScoringText(args.scoringBase, context), relevantQuestions, { followUps: args.followUps });

  if (args.apply) {
    if (!(await args.apply(results, new Date(), args.revision))) {
      const current = await args.readRevision();
      return { applied: false, revision: current ?? args.revision, answers: args.answers };
    }
    return { applied: true, revision: args.revision, answers: await args.reload() };
  }
  const current = await args.readRevision();
  if (current === null || !shouldApplyRevision(args.revision, current) || !args.applyOps || !args.transaction) {
    return { applied: false, revision: current ?? args.revision, answers: args.answers };
  }
  await args.transaction(args.applyOps(results, new Date(), args.revision));
  return { applied: true, revision: args.revision, answers: await args.reload() };
}
