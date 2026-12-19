"use client";
import * as React from "react";
import { Check, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { JobWorkspace } from "../skills/[jobId]/job-workspace";
import { generateQuestions, getJob } from "@/lib/skills/jobs/client";
import { refreshSkillJobBrief, skillJobStatus, startSkillJob } from "@/lib/prompt-bot/client";
import type { JobView } from "@/lib/skills/jobs/types";
import type { SessionView } from "@/lib/prompt-bot/sessions";
import { cn } from "@/lib/utils";
import { Workspace } from "./workspace";

export type SessionStep = "prompt" | "skill" | "download";
export const SESSION_STEPS: { id: SessionStep; label: string }[] = [
  { id: "prompt", label: "Prompt" },
  { id: "skill", label: "Skill questions & files" },
  { id: "download", label: "Skills & download" },
];

export function stepFromSessionHash(hash: string, hasSkill: boolean): SessionStep {
  const id = hash.replace(/^#/, "");
  if (id === "skill" || id === "download") return hasSkill ? id : "prompt";
  return "prompt";
}

type Props = {
  initial: SessionView;
  initialJob: JobView | null;
  /** The prompt has changed since the skill's brief was written from it. */
  promptChanged?: boolean;
  aiConfigured: boolean;
  isAdmin: boolean;
  maxFileBytes: number;
};

/**
 * One prompt, three steps on one page: the prompt itself, then (after "Build a skill from this prompt")
 * the Skills Builder's questions, files, skills and download for the skill made from it. Both stay
 * mounted, so switching steps never loses typing. The step lives in the URL hash.
 */
export function SessionSteps({ initial, initialJob, promptChanged = false, aiConfigured, isAdmin, maxFileBytes }: Props) {
  const [job, setJob] = React.useState<JobView | null>(initialJob);
  const [step, setStep] = React.useState<SessionStep>("prompt");
  const [building, setBuilding] = React.useState(false);
  const [changed, setChanged] = React.useState(promptChanged);
  const [refreshing, setRefreshing] = React.useState(false);
  /** Bumped after the brief is rewritten, so the skill steps reload with the new brief and questions. */
  const [jobKey, setJobKey] = React.useState(0);
  /** The prompt step's "send pending saves", so nothing typed there is missed by the checks below. */
  const flushRef = React.useRef<(() => Promise<void>) | null>(null);
  const registerFlush = React.useCallback((flush: () => Promise<void>) => {
    flushRef.current = flush;
  }, []);
  const hasSkill = job !== null;

  /** Bumped by every brief check, build and update; a check's reply is used only if nothing came after it. */
  const briefEpoch = React.useRef(0);
  const stepRef = React.useRef<SessionStep>("prompt");
  React.useEffect(() => {
    stepRef.current = step;
  });

  /** Saves what was typed on the prompt step, then asks the server whether the skill's brief is out of date. */
  const checkBrief = React.useCallback(async () => {
    const epoch = ++briefEpoch.current;
    await flushRef.current?.();
    const status = await skillJobStatus(initial.id);
    if (status.ok && epoch === briefEpoch.current) setChanged(status.data.stale);
  }, [initial.id]);

  React.useEffect(() => {
    const read = () => {
      const next = stepFromSessionHash(window.location.hash, hasSkill);
      if (next !== "prompt" && stepRef.current === "prompt" && hasSkill) void checkBrief();
      setStep(next);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [hasSkill, checkBrief]);

  function go(next: SessionStep) {
    if (next !== "prompt" && step === "prompt" && hasSkill) void checkBrief();
    setStep(next);
    window.history.replaceState(null, "", `#${next}`);
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  async function buildSkill() {
    if (job) return go("skill");
    briefEpoch.current += 1;
    setBuilding(true);
    try {
      await flushRef.current?.();
      const started = await startSkillJob(initial.id);
      if (!started.ok) return void toast.error(started.message);
      const loaded = await getJob(started.data.jobId);
      if (!loaded.ok) return void toast.error(loaded.message);
      setJob(loaded.data);
      go("skill");
    } finally {
      setBuilding(false);
    }
  }

  async function refreshBrief() {
    briefEpoch.current += 1;
    setRefreshing(true);
    try {
      await flushRef.current?.();
      const refreshed = await refreshSkillJobBrief(initial.id);
      if (!refreshed.ok) return void toast.error(refreshed.message);
      // Answers to questions that still apply are kept when the questions are rewritten.
      const rewritten = await generateQuestions(refreshed.data.jobId);
      const loaded = rewritten.ok ? rewritten : await getJob(refreshed.data.jobId);
      if (!loaded.ok) return void toast.error(loaded.message);
      setJob(loaded.data);
      setJobKey((k) => k + 1);
      setChanged(false);
      if (rewritten.ok) toast.success("Skill brief and questions updated from your prompt.");
      else toast.warning(`Skill brief updated, but the questions couldn't be rewritten: ${rewritten.message} Press Regenerate to try again.`);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <nav aria-label="Prompt to skill">
        <ol className="mx-auto grid max-w-3xl grid-cols-1 gap-2 sm:grid-cols-3">
          {SESSION_STEPS.map((s, i) => {
            const current = step === s.id;
            const locked = s.id !== "prompt" && !hasSkill;
            const done = s.id === "prompt" && hasSkill && !current;
            return (
              <li key={s.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => go(s.id)}
                  disabled={locked}
                  title={locked ? "Enhance your prompt, then build a skill from it" : undefined}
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
                  {locked && <span className="sr-only"> (enhance your prompt, then build a skill from it)</span>}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div hidden={step !== "prompt"}>
        <Workspace
          initial={initial}
          skill={{ hasSkill, building, onBuild: () => void buildSkill(), registerFlush }}
        />
      </div>
      {job && changed && step !== "prompt" && (
        <div role="status" className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 rounded-2xl bg-warning/10 px-4 py-3 text-sm">
          <p className="min-w-0 flex-1 basis-72">
            Your prompt has changed since this skill was started. Updating rewrites the skill brief from your prompt, replacing any edits you made to the brief. Your answers and files are kept.
          </p>
          <Button size="sm" variant="outline" onClick={() => void refreshBrief()} disabled={refreshing} aria-busy={refreshing || undefined}>
            {refreshing ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />}
            {refreshing ? "Updating…" : "Update the skill brief"}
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
            embedded={{
              step: step === "download" ? "skills" : "questions",
              onStep: (next) => go(next === "skills" ? "download" : "skill"),
              onBackToPrompt: () => go("prompt"),
            }}
          />
        </div>
      )}
    </div>
  );
}
