-- The ChatGPT workspace agent setup written with each plugin version (name, description, instructions, builder brief, starters).
ALTER TABLE "skill_plugin_versions" ADD COLUMN "agent_setup" JSONB;
