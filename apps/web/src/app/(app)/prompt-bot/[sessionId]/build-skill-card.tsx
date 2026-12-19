"use client";
import { ArrowRight, Blocks, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = { hasSkill: boolean; building: boolean; onBuild(): void };

/**
 * Under the enhanced prompt: the way into steps 2–3. The context gathered here becomes the skill's brief,
 * so the person is asked only what a reusable skill still needs.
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
            {hasSkill ? "Your skill from this prompt" : "Doing this again and again? Turn it into a Claude skill"}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground text-pretty">
            {hasSkill
              ? "Carry on with its questions, files and download. Everything you answered here is already in it."
              : "Everything you answered here goes into the skill. You'll only be asked what's still missing, such as templates, examples and brand files."}
          </p>
        </div>
      </div>
      <Button onClick={onBuild} disabled={building} aria-busy={building || undefined} className="shrink-0">
        {building ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <ArrowRight className="size-4" aria-hidden />}
        {building ? "Writing your skill brief…" : hasSkill ? "Continue your skill" : "Build a skill from this prompt"}
      </Button>
    </section>
  );
}
