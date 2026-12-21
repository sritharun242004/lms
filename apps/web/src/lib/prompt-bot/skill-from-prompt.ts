import { createHash } from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { enhanceTaskBrief, nameTask } from "@/lib/ai/claude";
import { AiNotConfiguredError, isAiConfigured } from "@/lib/ai/config";
import { consumeAiUsage } from "@/lib/ai/usage";
import { buildEnhanceTaskMessage } from "@/lib/skills/jobs/instructions";
import { generateQuestionsForTask } from "@/lib/skills/jobs/task-questions";
import { JOB_LIMITS } from "@/lib/skills/limits";
import { withFollowUps } from "./follow-ups";
import type { SessionView } from "./sessions";

/**
 * "Build a skill from this prompt": a Prompt Bot prompt becomes a Skills Builder task without the person
 * typing anything again. The task's brief is written from the prompt, every Design Think answer and every
 * answered quick question, so the Skills Builder question writer (told never to ask what the brief already
 * answers) asks only what is still missing for a reusable skill: templates, examples, brand files,
 * standing rules and what changes each run.
 */

type ContextSource = Pick<SessionView, "title" | "basePrompt" | "matrices" | "answers">;

/** Everything the person told Prompt Bot, as plain Markdown: their prompt, then each answered topic. */
export function composePromptContext(session: ContextSource): string {
  const byId = new Map(session.answers.map((a) => [a.questionId, a]));
  const topics = session.matrices
    .flatMap((m) => m.questions)
    .map((q) => {
      const a = byId.get(q.id);
      if (!a || a.notRelevant) return null;
      const text = withFollowUps(a.answer, a.followUps);
      return text ? `**${q.text}**\n${text}` : null;
    })
    .filter((t): t is string => t !== null);
  const parts = [session.basePrompt.trim()];
  if (topics.length) parts.push(`## What I told Prompt Bot about it\n\n${topics.join("\n\n")}`);
  return parts.join("\n\n").slice(0, JOB_LIMITS.descriptionChars);
}

/** A prompt's first line cut to a word boundary: the fallback title when naming the task fails. */
export function shortTitle(text: string, limit = 48): string {
  const line = text.trim().split("\n")[0]?.trim().replace(/[.!?:;,]+$/, "") ?? "";
  if (line.length <= limit) return line || "Untitled task";
  // Prefer the whole first sentence when it fits.
  const sentence = line.split(/(?<=[.!?])\s/)[0].replace(/[.!?:;,]+$/, "");
  if (sentence.length <= limit) return sentence;
  const cut = line.slice(0, limit + 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 20 ? cut.slice(0, space) : line.slice(0, limit)).replace(/[.!?:;,]+$/, "")}…`;
}

/**
 * The task's title: a short name for it (2 to 5 words) when AI is available, so the plugin's default name
 * and ID read well, or the prompt's first line cut to a word boundary. Runs alongside the brief and is not
 * metered separately: it is part of starting the skill.
 */
async function taskTitle(view: SessionView, context: string): Promise<string> {
  const fallback = shortTitle(view.title);
  if (!isAiConfigured()) return fallback;
  try {
    const name = (await nameTask(context)).slice(0, JOB_LIMITS.titleChars);
    return name.split(/\s+/).length <= 8 && name.length >= 3 ? name : fallback;
  } catch {
    return fallback;
  }
}

/** Fingerprint of the context a brief was written from; a different value means the prompt changed since. */
export const contextHash = (context: string) => createHash("sha256").update(context).digest("hex");

/**
 * The brief for the new task: the context rewritten by the Skills Builder brief writer (the 9 standard
 * sections) when AI is available, or the plain context when it is not or the call fails, so the flow
 * never blocks on it.
 */
export async function writeSkillBrief(
  userId: string,
  title: string,
  context: string,
): Promise<{ brief: string; written: boolean; error?: unknown }> {
  if (!isAiConfigured()) return { brief: context, written: false };
  try {
    await consumeAiUsage(userId, "skill_enhance");
    const brief = await enhanceTaskBrief(buildEnhanceTaskMessage({ title, description: context }));
    return { brief, written: true };
  } catch (error) {
    return { brief: context, written: false, error };
  }
}

/** Opens the prompt's skill task, creating it the first time. Null when the prompt isn't the caller's. */
export async function startSkillFromPrompt(
  view: SessionView,
  userId: string,
): Promise<{ jobId: string; created: boolean } | null> {
  const owned = await prisma.promptBotSession.findFirst({
    where: { id: view.id, userId },
    select: { id: true, skillJob: { select: { id: true } } },
  });
  if (!owned) return null;
  if (owned.skillJob) return { jobId: owned.skillJob.id, created: false };

  const context = composePromptContext(view);
  const title = await taskTitle(view, context);
  const { brief } = await writeSkillBrief(userId, title, context);
  try {
    const job = await prisma.skillJob.create({
      data: { userId, title, description: brief, sourceSessionId: view.id, sourceContextHash: contextHash(context) },
      select: { id: true },
    });
    return { jobId: job.id, created: true };
  } catch (error) {
    // Two clicks at once: the unique link means the other request created it; open that one.
    const existing = await prisma.skillJob.findFirst({ where: { sourceSessionId: view.id, userId }, select: { id: true } });
    if (existing) return { jobId: existing.id, created: false };
    throw error;
  }
}

/**
 * "Update the skill brief" after the prompt changed: rewrites the brief from the prompt as it is now. The
 * task's answers, files and skills are kept; the caller rewrites the questions next. Null when there is no
 * skill for this prompt.
 */
/** The brief couldn't be rewritten; `cause` says why (no AI key, the daily limit, a failed call). */
export class BriefRewriteError extends Error {
  constructor(readonly cause: unknown) {
    super("The skill brief could not be rewritten");
    this.name = "BriefRewriteError";
  }
}

/**
 * Rewrites the skills' brief from the prompt as it is now. The skills were planned from the old brief, so their
 * plan mark is cleared (the next build plans them again, even if this request's build never starts), and a task
 * that has questions gets them rewritten for the new brief (answers to questions that still apply are kept).
 */
export async function refreshSkillBrief(view: SessionView, userId: string): Promise<{ jobId: string } | null> {
  const job = await prisma.skillJob.findFirst({ where: { sourceSessionId: view.id, userId }, select: { id: true, title: true, questionsGeneratedAt: true } });
  if (!job) return null;
  const context = composePromptContext(view);
  const { brief, written, error } = await writeSkillBrief(userId, job.title, context);
  // Never swap a written (or hand-edited) brief for the raw context: leave it and say why it didn't change.
  if (!written) throw new BriefRewriteError(error ?? new AiNotConfiguredError());
  await prisma.skillJob.update({ where: { id: job.id }, data: { description: brief, sourceContextHash: contextHash(context), suggestedAt: null } });
  if (job.questionsGeneratedAt) {
    try {
      await generateQuestionsForTask(job.id, userId);
    } catch (e) {
      // The brief is rewritten either way; old questions stay until the person regenerates them under Fine-tune.
      console.error("[prompt-bot] question rewrite after a prompt change failed:", e instanceof Error ? e.name : "unknown");
    }
  }
  return { jobId: job.id };
}

/** Whether the prompt has changed since its skill's brief was written. Null when the prompt has no skill. */
export async function skillBriefStatus(view: SessionView, userId: string): Promise<{ jobId: string; stale: boolean } | null> {
  const job = await prisma.skillJob.findFirst({ where: { sourceSessionId: view.id, userId }, select: { id: true, sourceContextHash: true } });
  if (!job) return null;
  return { jobId: job.id, stale: job.sourceContextHash !== null && job.sourceContextHash !== contextHash(composePromptContext(view)) };
}
