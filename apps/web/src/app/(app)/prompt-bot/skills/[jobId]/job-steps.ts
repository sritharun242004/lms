import { unansweredQuestionIds } from "@/lib/prompt-bot/scoring";
import type { AnswerView } from "@/lib/prompt-bot/sessions";
import { descriptionLength } from "@/lib/skills/jobs/task-text";
import type { JobView, TaskQuestionView } from "@/lib/skills/jobs/types";
import { JOB_LIMITS } from "@/lib/skills/limits";

export type JobStep = "task" | "questions" | "skills";
export const JOB_STEPS: { id: JobStep; label: string }[] = [
  { id: "task", label: "Task" },
  { id: "questions", label: "Questions" },
  { id: "skills", label: "Skills" },
];
/** Hashes from before tasks (Job · Files · Questions · Skills) keep opening the step that replaced them. */
const HASH_ALIASES: Record<string, JobStep> = { job: "task", files: "questions" };

export function stepFromHash(hash: string): JobStep {
  const id = hash.replace(/^#/, "");
  if (HASH_ALIASES[id]) return HASH_ALIASES[id];
  return JOB_STEPS.some((s) => s.id === id) ? (id as JobStep) : "task";
}

/**
 * Questions and Skills open once the description is long enough to write questions from, or as soon
 * as the task has questions (every migrated job does), so a short old description never locks it.
 */
export function canLeaveTask(description: string, questionCount: number): boolean {
  return questionCount > 0 || descriptionLength(description) >= JOB_LIMITS.descriptionMinChars;
}

const byOrder = (a: TaskQuestionView, b: TaskQuestionView) => a.order - b.order;
/** "Answer now (same every time)": the questions that are answered, scored and take files. */
export const fixedQuestions = (questions: TaskQuestionView[]) => questions.filter((q) => q.kind === "FIXED").sort(byOrder);
/** "Asked each time you use it": never answered here. */
export const perUseQuestions = (questions: TaskQuestionView[]) => questions.filter((q) => q.kind === "PER_USE").sort(byOrder);

export const POLL_FIRST_MS = 3000;
export const POLL_MAX_MS = 15_000;
/**
 * Past the longest a one-click build can run before the server reports it interrupted: up to 5.5 minutes
 * waiting for file analyses and about 2 planning, then the 10-minute writing window, plus a minute.
 */
export const POLL_CAP_MS = 19 * 60_000;

export function nextPollDelay(previous: number): number {
  return Math.min(Math.round(previous * 1.5), POLL_MAX_MS);
}

export function unansweredCount(questions: { id: string }[], answerFor: (id: string) => AnswerView): number {
  return unansweredQuestionIds(questions.map((q) => answerFor(q.id))).length;
}

/**
 * What the page polls for: files being analysed and the plugin being written. Empty means nothing to
 * wait for. The plugin's part names the version it builds on, so a second Generate restarts polling.
 */
export function pollKey(job: JobView): string {
  return [
    ...job.files.filter((f) => f.analysisStatus === "PENDING").map((f) => `f:${f.id}`),
    ...(job.plugin.status === "GENERATING" ? [`p:${job.plugin.latestVersion}`] : []),
  ].join(",");
}

/**
 * Applies a poll: only rows that were waiting and have finished change, and only their status fields,
 * so text the user is typing (description, names, purposes) is never overwritten by the server copy.
 */
export function mergePolled(local: JobView, fresh: JobView): { job: JobView; analysed: boolean } {
  const freshFiles = new Map(fresh.files.map((f) => [f.id, f]));
  let analysed = false;
  const files = local.files.map((f) => {
    const next = freshFiles.get(f.id);
    if (f.analysisStatus !== "PENDING" || !next || next.analysisStatus === "PENDING") return f;
    if (next.analysisStatus === "READY") analysed = true;
    return { ...f, analysisStatus: next.analysisStatus, analysis: next.analysis, analysisEdited: next.analysisEdited, analysisError: next.analysisError };
  });
  const next = fresh.plugin;
  const generating = local.plugin.status === "GENERATING";
  const finished = generating && next.status !== "GENERATING";
  const plugin = finished
    ? { ...local.plugin, status: next.status, validationErrors: next.validationErrors, latestVersion: next.latestVersion, versions: next.versions, agentSetup: next.agentSetup }
    : local.plugin;
  // A one-click build plans the skills on the server, replacing them: take that new set while it runs (so its
  // progress moves on). The same set is left as it is, so a purpose typed during a build is never overwritten.
  const ids = (list: JobView["skills"]) => list.map((sk) => sk.id).sort().join(",");
  const replaced = generating && ids(fresh.skills) !== ids(local.skills);
  const skills = replaced ? fresh.skills : local.skills;
  const suggestedAt = replaced ? fresh.suggestedAt : local.suggestedAt;
  return { job: { ...local, files, plugin, skills, suggestedAt }, analysed };
}
