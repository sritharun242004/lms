"use client";
import * as React from "react";
import { Check, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { JobWorkspace } from "../skills/[jobId]/job-workspace";
import { buildAgent, getJob } from "@/lib/skills/jobs/client";
import { refreshSkillJobBrief, skillJobStatus, startSkillJob } from "@/lib/prompt-bot/client";
import type { JobView } from "@/lib/skills/jobs/types";
import type { SessionView } from "@/lib/prompt-bot/sessions";
import { cn } from "@/lib/utils";
import { Workspace } from "./workspace";

export type SessionStep = "prompt" | "agent";
export const SESSION_STEPS: { id: SessionStep; label: string }[] = [
  { id: "prompt", label: "Prompt" },
  { id: "agent", label: "Skills" },
];

/** #agent opens the agent once there is one; #skill and #download (the earlier three steps) open it too. */
export function stepFromSessionHash(hash: string, hasAgent: boolean): SessionStep {
  const id = hash.replace(/^#/, "");
  return hasAgent && (id === "agent" || id === "skill" || id === "download") ? "agent" : "prompt";
}

type Props = {
  initial: SessionView;
  initialJob: JobView | null;
  /** The prompt has changed since the agent's brief was written from it. */
  promptChanged?: boolean;
  aiConfigured: boolean;
  isAdmin: boolean;
  maxFileBytes: number;
};

/**
 * One prompt, two steps on one page: the prompt, then (after "Build my skills") the skills built from
 * it, with its build progress, result and optional fine-tuning. Both stay mounted, so switching steps never
 * loses typing. The step lives in the URL hash.
 */
export function SessionSteps({ initial, initialJob, promptChanged = false, aiConfigured, isAdmin, maxFileBytes }: Props) {
  const [job, setJob] = React.useState<JobView | null>(initialJob);
  const [step, setStep] = React.useState<SessionStep>("prompt");
  const [building, setBuilding] = React.useState(false);
  const [changed, setChanged] = React.useState(promptChanged);
  const [refreshing, setRefreshing] = React.useState(false);
  /** Bumped when the agent is (re)built from here, so its view reloads with the new state. */
  const [jobKey, setJobKey] = React.useState(0);
  /** The prompt step's "send pending saves", so nothing typed there is missed below. */
  const flushRef = React.useRef<(() => Promise<void>) | null>(null);
  const registerFlush = React.useCallback((flush: () => Promise<void>) => {
    flushRef.current = flush;
  }, []);
  const hasAgent = job !== null;

  /** Bumped by every brief check, build and update; a check's reply is used only if nothing came after it. */
  const briefEpoch = React.useRef(0);
  const stepRef = React.useRef<SessionStep>("prompt");
  React.useEffect(() => {
    stepRef.current = step;
  });

  /** Saves what was typed on the prompt step, then asks the server whether the agent's brief is out of date. */
  const checkBrief = React.useCallback(async () => {
    const epoch = ++briefEpoch.current;
    await flushRef.current?.();
    const status = await skillJobStatus(initial.id);
    if (status.ok && epoch === briefEpoch.current) setChanged(status.data.stale);
  }, [initial.id]);

  /**
   * The skills step updates its own copy of the task as a build runs and finishes; this page's copy is refreshed
   * when the prompt step shows again, so its card knows whether the skills are built (and never starts a second
   * build of finished skills).
   */
  const jobId = job?.id ?? null;
  const refreshJob = React.useCallback(async () => {
    if (!jobId) return null;
    const loaded = await getJob(jobId);
    if (!loaded.ok) return null;
    setJob(loaded.data);
    return loaded.data;
  }, [jobId]);

  React.useEffect(() => {
    const read = () => {
      const next = stepFromSessionHash(window.location.hash, hasAgent);
      if (next === "agent" && stepRef.current === "prompt" && hasAgent) void checkBrief();
      if (next === "prompt" && stepRef.current === "agent") void refreshJob();
      setStep(next);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [hasAgent, checkBrief, refreshJob]);

  function go(next: SessionStep) {
    if (next === "agent" && step === "prompt" && hasAgent) void checkBrief();
    if (next === "prompt" && step === "agent") void refreshJob();
    setStep(next);
    window.history.replaceState(null, "", `#${next}`);
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  /** Starts the build and shows the skills step with its progress. Whether the build started. */
  async function startBuild(id: string, replan = false): Promise<boolean> {
    const started = await buildAgent(id, { replan });
    if (!started.ok) toast.error(started.message);
    const loaded = await getJob(id);
    if (!loaded.ok) {
      toast.error(loaded.message);
      return false;
    }
    setJob(loaded.data);
    setJobKey((k) => k + 1);
    go("agent");
    return started.ok;
  }

  /**
   * "Build my skills": writes the skills' brief from this prompt the first time (or again, when the prompt changed
   * since it was written), then builds. Skills already built or building just open.
   */
  async function buildFromPrompt() {
    briefEpoch.current += 1;
    setBuilding(true);
    try {
      await flushRef.current?.();
      if (!job) {
        const started = await startSkillJob(initial.id);
        if (!started.ok) return void toast.error(started.message);
        return void (await startBuild(started.data.jobId));
      }
      const fresh = (await refreshJob()) ?? job;
      if (fresh.plugin.latestVersion > 0 || fresh.plugin.status === "GENERATING") return go("agent");
      const status = await skillJobStatus(initial.id);
      if (status.ok && status.data.stale) {
        const refreshed = await refreshSkillJobBrief(initial.id);
        if (!refreshed.ok) return void toast.error(refreshed.message);
        setChanged(false);
        return void (await startBuild(refreshed.data.jobId, true));
      }
      await startBuild(fresh.id);
    } finally {
      setBuilding(false);
    }
  }

  /** The prompt changed: rewrite the brief from it, then plan the skills again and build. */
  async function updateAndRebuild() {
    briefEpoch.current += 1;
    setRefreshing(true);
    try {
      await flushRef.current?.();
      const refreshed = await refreshSkillJobBrief(initial.id);
      if (!refreshed.ok) return void toast.error(refreshed.message);
      // The brief is rewritten either way, and the server plans the skills again on the next build even if this
      // one doesn't start (a daily limit, a build already running); the note stays until one does.
      if (await startBuild(refreshed.data.jobId, true)) setChanged(false);
    } finally {
      setRefreshing(false);
    }
  }

  const built = job !== null && job.plugin.latestVersion > 0;
  return (
    <div className="flex flex-col gap-5">
      <nav aria-label="Prompt to skills">
        <ol className="mx-auto grid max-w-xl grid-cols-2 gap-2">
          {SESSION_STEPS.map((s, i) => {
            const current = step === s.id;
            const locked = s.id === "agent" && !hasAgent;
            const done = s.id === "prompt" && hasAgent && !current;
            return (
              <li key={s.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => go(s.id)}
                  disabled={locked}
                  title={locked ? "Enhance your prompt, then build skills from it" : undefined}
                  aria-current={current ? "step" : undefined}
                  className={cn(
                    "flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-55",
                    current ? "bg-primary text-primary-foreground" : "bg-white/55 text-muted-foreground hover:bg-white/80 hover:text-foreground dark:bg-white/5 dark:hover:bg-white/10",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-full text-xs tabular-nums",
                      current ? "bg-white/20" : done ? "bg-success/15 text-success" : "bg-black/5 dark:bg-white/10",
                    )}
                  >
                    {done ? <Check className="size-3" strokeWidth={3} /> : i + 1}
                  </span>
                  <span className="min-w-0 truncate">{s.label}</span>
                  {locked && <span className="sr-only"> (enhance your prompt, then build skills from it)</span>}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div hidden={step !== "prompt"}>
        <Workspace
          initial={initial}
          skill={{ hasSkill: built, building, onBuild: () => void buildFromPrompt(), registerFlush }}
        />
      </div>
      {job && changed && step === "agent" && (
        <div role="status" className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 rounded-2xl bg-warning/10 px-4 py-3 text-sm">
          <p className="min-w-0 flex-1 basis-72">
            Your prompt has changed since these skills were built. Rebuild them from the prompt as it is now; any edits you made to their brief are replaced.
          </p>
          <Button size="sm" variant="outline" onClick={() => void updateAndRebuild()} disabled={refreshing} aria-busy={refreshing || undefined}>
            {refreshing ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />}
            {refreshing ? "Updating…" : "Update and rebuild"}
          </Button>
        </div>
      )}
      {job && (
        <div hidden={step === "prompt"}>
          <JobWorkspace
            key={jobKey}
            initial={job}
            aiConfigured={aiConfigured}
            isAdmin={isAdmin}
            maxFileBytes={maxFileBytes}
            simple
            embedded={{ onBackToPrompt: () => go("prompt") }}
          />
        </div>
      )}
    </div>
  );
}
