# Prompt Bot → Skill: continue from a prompt into a Claude plugin

Status: agreed (2026-12-19). Decisions: skill steps live on the same Prompt Bot page as steps 2–3; the button appears after the first Enhance. Builds on `feat/ready-to-run-prompts` (quick follow-up questions, ready-to-run prompts).

## Goal

A person who has worked through a prompt in Prompt Bot (their task, the 8 Design Think answers and the
quick follow-up answers) can turn it into a reusable Claude skill **from the same screen**, without
typing that context again. The app then asks only what is still missing to build the full plugin
(templates, examples, brand files, standing rules, what changes each run), and generates and downloads
it exactly as Skills Builder does today.

The standalone Skills Builder tab stays as it is.

## Why this works with little new machinery

- Skills Builder already writes its questions from a task brief and is told never to ask what the
  brief already answers (`QUESTIONS_SYSTEM`: "Never ask what the description already answers fully",
  `coveredByDescription`). Seeding the brief with the Prompt Bot context is what stops repeat questions.
- It already splits **Answer now** (fixed) from **Asked each time** (per-use) questions, takes files per
  question (template, reference, input, brand), analyses them into style guides, plans the main and
  sub-skills, and generates and packages the plugin.
- `JobWorkspace` (`app/(app)/prompt-bot/skills/[jobId]/job-workspace.tsx`) is one client component with
  Task, Questions and Skills panels, so it can be embedded rather than rebuilt.

## Flow

1. **Prompt Bot session page.** Once the first enhanced prompt exists, a card under it: *"Doing this again and again? Turn
   it into a Claude skill."* with **Build a skill from this prompt**.
2. **Click.** The server creates (or reopens) the skill task linked to this prompt:
   - title: the prompt's title;
   - brief: written from the prompt, every Design Think answer and every answered quick question,
     phrased as a recurring task (purpose, when it is used, steps, output, audience, quality bar,
     constraints). Written with Haiku (the existing task-brief writer); if that fails, a plain
     deterministic composition is used so the flow never blocks.
3. **The same page becomes three steps:** `1 Prompt` · `2 Skill questions & files` · `3 Skills & download`.
   Steps 2 and 3 are the existing Skills Builder panels, embedded. The Task step is not shown; the brief
   sits in a collapsed "Skill brief (from your prompt)" box that can be edited.
4. **Step 2** writes the questions on first open: only what the brief does not cover, so typically:
   upload your template, past examples, brand files; standing rules; plus the inferred
   "Asked each time" inputs (for example client name, date). Nothing from Prompt Bot is asked again.
5. **Step 3** is unchanged: Create my skills → Generate plugin → Download for Claude / Download to share.
6. The linked task also appears in the Skills Builder list, labelled "From prompt: …", with a link back.

## Data

- `SkillJob.sourceSessionId String? @unique` → `PromptBotSession` (`onDelete: SetNull`). One skill task per
  prompt; pressing the button again reopens it.
- No other schema change. Answers, files, skills and plugin versions use the existing tables.

## API

- `POST /api/v1/prompt-bot/sessions/[id]/skill-job` → `{ jobId }`. Creates the linked job with the composed
  brief, or returns the existing one. Owner-only, Prompt Bot access rule.
- Everything after that uses the existing `/api/v1/prompt-bot/skill-jobs/[id]/…` routes.

## Rules and limits

- Access: same as Prompt Bot and Skills Builder (`lib/prompt-bot/access.ts`).
- AI usage: the brief costs one `skill_enhance`; questions, file analyses, skill drafts and plugin
  generations use the existing Skills Builder daily limits.
- Prompt changed after the skill was started: step 2 shows "Your prompt has changed since this skill was
  started" with **Update the skill brief**, which rewrites the brief and regenerates questions while
  keeping answers (`planQuestionChanges` already preserves answered rows). (Phase 3.)

## Out of scope

- Any change to the standalone Skills Builder flow.
- Turning a skill back into a prompt.
- Running the skill inside the app (separate idea: test-run before download).

## Phases

1. **Link and seed.** Migration (`source_session_id`), `composeSkillBrief(session)` (Haiku + fallback),
   `POST …/skill-job`, tests.
2. **Same-screen steps.** `JobWorkspace` gets an `embedded` mode (no Task step, brief box instead), the
   session page gets the 3-step bar (`#prompt`, `#skill`, `#download`), questions auto-written on first
   open, local end-to-end check with the calendar example.
3. **Polish.** "From prompt" label and back link in Skills Builder, changed-prompt banner, deploy.
