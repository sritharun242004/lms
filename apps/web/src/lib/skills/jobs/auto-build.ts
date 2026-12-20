/**
 * The one-click build ("Build my ChatGPT agent"): from a task with a brief to a finished version, with no
 * questions or review screens. One background run waits for any uploaded files to be analysed, plans the
 * skills when there are none yet, then writes everything (skills, agent setup) exactly as Generate does.
 * It reuses Generate's claim: the plugin is GENERATING from the click until the version is stored, so the
 * page shows one progress state and a second click is refused.
 */
import { prisma } from "@/lib/db/prisma";
import { consumeAiUsage } from "@/lib/ai/usage";
import { ANALYSIS_STALE_MS } from "../limits";
import { EmptyDescriptionError, JobNotFoundError, PluginGeneratingError } from "./errors";
import { activeFiles, loadJobView, notGeneratingPlugin } from "./jobs";
import { PLUGIN_GENERATION_FAILED_MESSAGE, pluginStructureErrors, runPluginGeneration } from "./plugin-generate";
import { planSkills } from "./skills";
import { isAnalysing, isGenerating } from "./staleness";
import type { PluginView } from "./types";

const logName = (error: unknown) => (error instanceof Error ? error.name : "unknown");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Claims the plugin and meters one plugin_generate unit (Suggest meters its own skill_split inside the run). */
export async function startAutoBuild(jobId: string, userId: string, now = new Date()): Promise<PluginView> {
  const job = await prisma.skillJob.findFirst({
    where: { id: jobId, userId },
    select: { description: true, pluginStatus: true, pluginGenerationStartedAt: true, pluginValidationErrors: true },
  });
  if (!job) throw new JobNotFoundError();
  if (!job.description.trim()) throw new EmptyDescriptionError();
  if (isGenerating(job.pluginStatus, job.pluginGenerationStartedAt, now)) throw new PluginGeneratingError();
  const claimed = await prisma.skillJob.updateMany({
    where: { id: jobId, userId, OR: notGeneratingPlugin(now) },
    data: { pluginStatus: "GENERATING", pluginValidationErrors: [], pluginGenerationStartedAt: now },
  });
  if (claimed.count === 0) throw new PluginGeneratingError();
  try {
    await consumeAiUsage(userId, "plugin_generate", now);
  } catch (error) {
    await prisma.skillJob.updateMany({
      where: { id: jobId, pluginStatus: "GENERATING", pluginGenerationStartedAt: now },
      data: { pluginStatus: job.pluginStatus, pluginGenerationStartedAt: job.pluginGenerationStartedAt, pluginValidationErrors: job.pluginValidationErrors },
    });
    throw error;
  }
  const view = await loadJobView(jobId, userId, now);
  if (!view) throw new JobNotFoundError();
  return view.plugin;
}

/** Runs in after(); never throws. Every state change is guarded by this run's claim. */
export async function runAutoBuild(jobId: string, userId: string, options: { pollMs?: number } = {}): Promise<void> {
  const pollMs = options.pollMs ?? 3000;
  let claim: Date | null = null;
  const ours = () => ({ id: jobId, pluginStatus: "GENERATING" as const, pluginGenerationStartedAt: claim });
  const fail = (errors: string[]) =>
    prisma.skillJob
      .updateMany({ where: ours(), data: { pluginStatus: "FAILED", pluginValidationErrors: errors } })
      .catch((e: unknown) => console.error("[skills-builder] could not record the build failure:", logName(e)));
  try {
    const job = await prisma.skillJob.findFirst({ where: { id: jobId, userId }, select: { pluginGenerationStartedAt: true } });
    if (!job?.pluginGenerationStartedAt) return;
    claim = job.pluginGenerationStartedAt;

    // Uploaded files are analysed in their own background runs; wait for them (an analysis older than its stale
    // window counts as finished, as it does everywhere else).
    const deadline = Date.now() + ANALYSIS_STALE_MS + 30_000;
    while ((await activeFiles(jobId)).some((f) => isAnalysing(f.analysisStatus, f.analysisStartedAt, new Date()))) {
      if (Date.now() > deadline) break;
      await sleep(pollMs);
    }

    const skills = () => prisma.skillJobSkill.findMany({ where: { jobId }, select: { role: true } });
    if (pluginStructureErrors(await skills()).length > 0) await planSkills(jobId, userId, new Date(), { forBuild: true });
    const invalid = pluginStructureErrors(await skills());
    if (invalid.length > 0) return void (await fail(invalid));

    // Restart the stale clock for the writing stage, so planning time doesn't count against it.
    const restarted = new Date();
    const moved = await prisma.skillJob.updateMany({ where: ours(), data: { pluginGenerationStartedAt: restarted } });
    if (moved.count === 0) return;
    claim = restarted;
    await runPluginGeneration(jobId, userId);
  } catch (error) {
    console.error("[skills-builder] build failed:", logName(error));
    if (claim) await fail([PLUGIN_GENERATION_FAILED_MESSAGE]);
  }
}
