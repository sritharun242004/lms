-- What the skill brief was last written from, so the prompt page can offer to update it after the prompt changes.
ALTER TABLE "skill_jobs" ADD COLUMN "source_context_hash" TEXT;
