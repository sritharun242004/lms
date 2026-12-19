"use client";
import * as React from "react";
import { CheckCircle2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { MatrixAnswers } from "./use-matrix-answers";

type Props = { state: MatrixAnswers; questionId: string };

/**
 * The scorer's follow-up questions for the open topic, asked here so every doubt is settled before the
 * prompt is written. Pick a likely answer or type one; the answers save on their own and count toward
 * the topic at the next check.
 */
export function FollowUpQuestions({ state, questionId }: Props) {
  const followUps = state.answerFor(questionId).followUps ?? [];
  // Whether each answer came from tapping an option (shown on the chip) or from typing (shown in the box).
  // Typing text that happens to equal an option stays in the box instead of jumping to the chip.
  const [tapped, setTapped] = React.useState<Record<string, boolean>>(() =>
    Object.fromEntries(followUps.map((f) => [f.id, f.options.includes(f.answer)])),
  );
  if (followUps.length === 0) return null;
  const open = followUps.filter((f) => !f.answer.trim()).length;

  return (
    <section aria-labelledby={`follow-ups-${questionId}`} className="mt-4 rounded-2xl border border-border/70 bg-white/45 p-4 dark:bg-white/5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id={`follow-ups-${questionId}`} className="text-sm font-semibold">
          Quick questions
        </h3>
        <p className="text-xs text-muted-foreground">
          {open === 0 ? "All answered. Check the answer to update the score." : `${open} to answer. They count toward this topic.`}
        </p>
      </div>
      <ol className="mt-3 flex flex-col gap-4">
        {followUps.map((f) => {
          const fromTap = tapped[f.id] ?? f.options.includes(f.answer);
          const picked = fromTap ? (f.options.find((o) => o === f.answer) ?? null) : null;
          const answered = Boolean(f.answer.trim());
          const inputId = `follow-up-${f.id}`;
          return (
            <li key={f.id} className="flex flex-col gap-2">
              <label htmlFor={inputId} className="flex items-start gap-2 text-sm font-medium leading-snug">
                <CheckCircle2
                  aria-hidden
                  className={cn("mt-0.5 size-4 shrink-0 transition-colors", answered ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground/40")}
                />
                {f.question}
              </label>
              {f.options.length > 0 && (
                <div className="flex flex-wrap gap-2 pl-6" role="group" aria-label={`Likely answers: ${f.question}`}>
                  {f.options.map((option) => {
                    const on = picked === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          setTapped((t) => ({ ...t, [f.id]: true }));
                          state.updateFollowUp(questionId, f.id, on ? "" : option);
                        }}
                        className={cn(
                          "rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60",
                          on
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-white/70 text-foreground hover:border-primary/50 hover:bg-primary/5 dark:bg-white/5",
                        )}
                      >
                        {option}
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="pl-6">
                <Input
                  id={inputId}
                  value={picked ? "" : f.answer}
                  onChange={(e) => {
                    setTapped((t) => ({ ...t, [f.id]: false }));
                    state.updateFollowUp(questionId, f.id, e.target.value);
                  }}
                  placeholder={f.options.length > 0 ? "Or type your own answer" : "Type your answer"}
                  className="h-9 bg-white/70 text-sm dark:bg-white/5"
                />
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
