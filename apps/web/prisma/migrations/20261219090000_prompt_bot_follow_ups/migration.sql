-- Follow-up questions the scorer asks for a Design Think topic that is not yet 3/3, with the answers.
ALTER TABLE "prompt_bot_answers" ADD COLUMN "follow_ups" JSONB NOT NULL DEFAULT '[]';
