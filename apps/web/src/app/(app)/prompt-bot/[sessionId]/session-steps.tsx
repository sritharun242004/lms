"use client";
import * as React from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { JobWorkspace } from "../skills/[jobId]/job-workspace";
import { getJob } from "@/lib/skills/jobs/client";
import { startSkillJob } from "@/lib/prompt-bot/client";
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
  aiConfigured: boolean;
  isAdmin: boolean;
  maxFileBytes: number;
};

/**
 * One prompt, three steps on one page: the prompt itself, then (after "Build a skill from this prompt")
 * the Skills Builder's questions, files, skills and download for the skill made from it. Both stay
 * mounted, so switching steps never loses typing. The step lives in the URL hash.
 */
export function SessionSteps({ initial, initialJob, aiConfigured, isAdmin, maxFileBytes }: Props) {
  const [job, setJob] = React.useState<JobView | null>(initialJob);
  const [step, setStep] = React.useState<SessionStep>("prompt");
  const [building, setBuilding] = React.useState(false);
  const hasSkill = job !== null;

  React.useEffect(() => {
    const read = () => setStep(stepFromSessionHash(window.location.hash, hasSkill));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [hasSkill]);

  function go(next: SessionStep) {
    setStep(next);
    window.history.replaceState(null, "", `#${next}`);
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  async function buildSkill() {
    if (job) return go("skill");
    setBuilding(true);
    try {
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
        <Workspace initial={initial} skill={{ hasSkill, building, onBuild: () => void buildSkill() }} />
      </div>
      {job && (
        <div hidden={step === "prompt"}>
          <JobWorkspace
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
