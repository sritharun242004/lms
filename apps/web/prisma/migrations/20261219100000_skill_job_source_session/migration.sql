-- A skill task built from a Prompt Bot prompt ("Build a skill from this prompt"). One task per prompt.
ALTER TABLE "skill_jobs" ADD COLUMN "source_session_id" TEXT;
CREATE UNIQUE INDEX "skill_jobs_source_session_id_key" ON "skill_jobs"("source_session_id");
ALTER TABLE "skill_jobs" ADD CONSTRAINT "skill_jobs_source_session_id_fkey" FOREIGN KEY ("source_session_id") REFERENCES "prompt_bot_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
