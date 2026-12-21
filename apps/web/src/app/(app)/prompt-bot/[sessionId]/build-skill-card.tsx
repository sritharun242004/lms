"use client";
import { ArrowRight, Bot, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = { hasSkill: boolean; building: boolean; onBuild(): void };

/**
 * Under the enhanced prompt: the way into the agent step. The context gathered here becomes the agent's
 * brief, so it builds with no further questions.
 */
export function BuildSkillCard({ hasSkill, building, onBuild }: Props) {
  return (
    <section aria-labelledby="build-skill-heading" className="glass flex flex-wrap items-center justify-between gap-4 rounded-[1.75rem] p-4 sm:p-5">
      <div className="flex min-w-0 flex-1 basis-72 items-start gap-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary dark:text-brand-400">
          <Bot className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 id="build-skill-heading" className="font-semibold">
            {hasSkill ? "Your ChatGPT agent from this prompt" : "Use this every week? Turn it into a ChatGPT agent"}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground text-pretty">
            {hasSkill
              ? "Open it to copy its setup and download it. Everything you answered here is already in it."
              : "One click builds an agent from everything you answered here, with its instructions and skills, ready to set up in ChatGPT."}
          </p>
        </div>
      </div>
      <Button onClick={onBuild} disabled={building} aria-busy={building || undefined} className="shrink-0">
        {building ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <ArrowRight className="size-4" aria-hidden />}
        {building ? "Starting the build…" : hasSkill ? "Open your agent" : "Build my ChatGPT agent"}
      </Button>
    </section>
  );
}
