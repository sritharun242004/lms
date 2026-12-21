/**
 * The one-click build ("Build my skills"): from a task with a brief to a finished version, with no
 * questions or review screens. One background run waits for any uploaded files to be analysed, plans the
 * skills when they are missing or weren't planned from the current brief (suggestedAt is cleared when the brief
 * is rewritten from a changed prompt), then writes everything
 * (skills, agent setup) exactly as Generate does. It reuses Generate's claim: the plugin is GENERATING from
 * the click until the version is stored, so the page shows one progress state and a second click is refused.
 */
import { prisma } from "@/lib/db/prisma";
import { consumeAiUsage, refundAiUsage } from "@/lib/ai/usage";
import { ANALYSIS_STALE_MS } from "../limits";
import {
  AlreadyGeneratingError,
  EmptyDescriptionError,
  FilesAnalysingError,
  JobNotFoundError,
  PluginGeneratingError,
  TooManySkillsError,
} from "./errors";
import { activeFiles, loadJobView, notGeneratingPlugin } from "./jobs";
import { PLUGIN_GENERATION_FAILED_MESSAGE, pluginStructureErrors, runPluginGeneration } from "./plugin-generate";
import { planSkills } from "./skills";
import { isAnalysing, isGenerating } from "./staleness";
import type { PluginView } from "./types";

const logName = (error: unknown) => (error instanceof Error ? error.name : "unknown");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const TOO_MANY_SKILLS_MESSAGE = "This task already has the most skills it can hold. Remove one under Fine-tune, then build again.";

export type BuildOptions = {
  /** Plan the skills again even when the current set is valid (the brief was rewritten from a changed prompt). */
  replan?: boolean;
};

/**
 * Claims the plugin and meters every unit the run will spend before answering, so a daily limit is reported
 * on the click instead of as a failed build: skill_split when the skills will be planned, and plugin_generate.
 * Returns whether the run is to plan the skills.
 */
export async function startAutoBuild(jobId: string, userId: string, now = new Date(), options: BuildOptions = {}): Promise<{ plugin: PluginView; plan: boolean }> {
  const job = await prisma.skillJob.findFirst({
    where: { id: jobId, userId },
    select: {
      description: true,
      suggestedAt: true,
      pluginStatus: true,
      pluginGenerationStartedAt: true,
      pluginValidationErrors: true,
      skills: { select: { role: true } },
    },
  });
  if (!job) throw new JobNotFoundError();
  if (!job.description.trim()) throw new EmptyDescriptionError();
  if (isGenerating(job.pluginStatus, job.pluginGenerationStartedAt, now)) throw new PluginGeneratingError();
  const plan = Boolean(options.replan) || job.suggestedAt === null || pluginStructureErrors(job.skills).length > 0;
  const claimed = await prisma.skillJob.updateMany({
    where: { id: jobId, userId, OR: notGeneratingPlugin(now) },
    data: { pluginStatus: "GENERATING", pluginValidationErrors: [], pluginGenerationStartedAt: now },
  });
  if (claimed.count === 0) throw new PluginGeneratingError();
  let metered = false;
  try {
    if (plan) {
      await consumeAiUsage(userId, "skill_split", now);
      metered = true;
    }
    await consumeAiUsage(userId, "plugin_generate", now);
  } catch (error) {
    if (metered) await refundAiUsage(userId, "skill_split", now).catch(() => {});
    await prisma.skillJob.updateMany({
      where: { id: jobId, pluginStatus: "GENERATING", pluginGenerationStartedAt: now },
      data: { pluginStatus: job.pluginStatus, pluginGenerationStartedAt: job.pluginGenerationStartedAt, pluginValidationErrors: job.pluginValidationErrors },
    });
    throw error;
  }
  const view = await loadJobView(jobId, userId, now);
  if (!view) throw new JobNotFoundError();
  return { plugin: view.plugin, plan };
}

/**
 * Files uploaded since the skills were last planned or built (the templates box, or Fine-tune) that no skill uses
 * yet go to the main skill, which bundles them, so a rebuild reads them. The mark then moves on, so a file the
 * person later takes off every skill stays off.
 */
async function adoptNewFiles(jobId: string): Promise<void> {
  const job = await prisma.skillJob.findFirst({ where: { id: jobId }, select: { suggestedAt: true, skills: { select: { id: true, role: true, fileIds: true } } } });
  const main = job?.skills.find((s) => s.role === "MAIN");
  if (!job || !main) return;
  const used = new Set(job.skills.flatMap((s) => s.fileIds));
  const since = job.suggestedAt ?? new Date(0);
  const fresh = (await activeFiles(jobId)).filter((f) => f.createdAt > since && !used.has(f.id)).map((f) => f.id);
  if (fresh.length > 0) await prisma.skillJobSkill.update({ where: { id: main.id }, data: { fileIds: [...main.fileIds, ...fresh] } });
  await prisma.skillJob.update({ where: { id: jobId }, data: { suggestedAt: new Date() } });
}

/** Planning failed before its AI call ran: its unit goes back too. */
const beforePlanningCall = (error: unknown) =>
  error instanceof TooManySkillsError ||
  error instanceof AlreadyGeneratingError ||
  error instanceof EmptyDescriptionError ||
  error instanceof JobNotFoundError ||
  error instanceof FilesAnalysingError;

/** Runs in after(); never throws. Every state change is guarded by this run's claim. */
export async function runAutoBuild(jobId: string, userId: string, options: { pollMs?: number; plan?: boolean; meteredAt?: Date } = {}): Promise<void> {
  const pollMs = options.pollMs ?? 3000;
  let claim: Date | null = null;
  let meteredAt: Date | null = options.meteredAt ?? null;
  let generating = false;
  /** Nothing will be written: hand back what was metered for it (on the day it was metered). */
  const refund = async (planning: boolean) => {
    if (!meteredAt) return;
    await refundAiUsage(userId, "plugin_generate", meteredAt).catch(() => {});
    if (planning && options.plan) await refundAiUsage(userId, "skill_split", meteredAt).catch(() => {});
  };
  const ours = () => ({ id: jobId, pluginStatus: "GENERATING" as const, pluginGenerationStartedAt: claim });
  const fail = (errors: string[]) =>
    prisma.skillJob
      .updateMany({ where: ours(), data: { pluginStatus: "FAILED", pluginValidationErrors: errors } })
      .catch((e: unknown) => console.error("[skills-builder] could not record the build failure:", logName(e)));
  try {
    const job = await prisma.skillJob.findFirst({ where: { id: jobId, userId }, select: { pluginGenerationStartedAt: true } });
    if (!job?.pluginGenerationStartedAt) return void (await refund(true));
    claim = job.pluginGenerationStartedAt;
    meteredAt ??= claim;

    // Uploaded files are analysed in their own background runs; wait for them (an analysis older than its stale
    // window counts as finished, as it does everywhere else).
    const deadline = Date.now() + ANALYSIS_STALE_MS + 30_000;
    while ((await activeFiles(jobId)).some((f) => isAnalysing(f.analysisStatus, f.analysisStartedAt, new Date()))) {
      if (Date.now() > deadline) break;
      await sleep(pollMs);
    }

    if (options.plan) await planSkills(jobId, userId, new Date(), { forBuild: true, claim });
    else await adoptNewFiles(jobId);
    const skills = await prisma.skillJobSkill.findMany({ where: { jobId }, select: { role: true } });
    const invalid = pluginStructureErrors(skills);
    if (invalid.length > 0) {
      await refund(false);
      return void (await fail(invalid));
    }

    // Restart the stale clock for the writing stage, so waiting and planning don't count against it.
    const restarted = new Date();
    const moved = await prisma.skillJob.updateMany({ where: ours(), data: { pluginGenerationStartedAt: restarted } });
    if (moved.count === 0) return void (await refund(false));
    claim = restarted;
    generating = true;
    await runPluginGeneration(jobId, userId);
  } catch (error) {
    console.error("[skills-builder] build failed:", logName(error));
    if (!claim) return;
    // Nothing was written: hand back the writing unit (planning's unit was spent if its AI call ran).
    if (!generating) await refund(beforePlanningCall(error));
    // A newer build took the claim while this one planned: it owns the plugin's state now.
    if (error instanceof PluginGeneratingError) return;
    await fail([error instanceof TooManySkillsError ? TOO_MANY_SKILLS_MESSAGE : PLUGIN_GENERATION_FAILED_MESSAGE]);
  }
}
