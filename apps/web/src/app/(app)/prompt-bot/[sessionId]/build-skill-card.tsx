"use client";
import { ArrowRight, Blocks, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = { hasSkill: boolean; building: boolean; onBuild(): void };

/**
 * Under the enhanced prompt: the way into the skills step. The context gathered here becomes the skills'
 * brief, so they build with no further questions.
 */
export function BuildSkillCard({ hasSkill, building, onBuild }: Props) {
  return (
    <section aria-labelledby="build-skill-heading" className="glass flex flex-wrap items-center justify-between gap-4 rounded-[1.75rem] p-4 sm:p-5">
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary dark:text-brand-400">
          <Blocks className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 id="build-skill-heading" className="font-semibold">
            {hasSkill ? "Your skills from this prompt" : "Use this every week? Turn it into skills"}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground text-pretty">
            {hasSkill
              ? "Open them to download and set up. Everything you answered here is already in them."
              : "One click builds skills from everything you answered here, ready for ChatGPT, Claude or any tool that takes skills."}
          </p>
        </div>
      </div>
      <Button onClick={onBuild} disabled={building} aria-busy={building || undefined} className="shrink-0">
        {building ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <ArrowRight className="size-4" aria-hidden />}
        {building ? "Starting the build…" : hasSkill ? "Open your skills" : "Build my skills"}
      </Button>
    </section>
  );
}
