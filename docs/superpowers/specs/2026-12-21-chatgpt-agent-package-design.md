# One-click ChatGPT workspace agent from a prompt or task

Status: agreed (2026-12-21). Decisions: ChatGPT agent first, Claude plugin as an extra download; build straight
from the prompt with no questions; the standalone Skills Builder uses the same simple flow.

## Problem

Getting from "Build a skill" to a download takes 7 clicks, 2 "…anyway?" confirms and 4 AI waits, with review
screens (skill names, labels, plugin ID, style guides) nobody needs to touch. The output is a Claude plugin
and the copy says "Claude" throughout, but participants are building **ChatGPT workspace agents**.

## What ChatGPT workspace agents take (checked 2026-12-20, help.openai.com 20001143 / 20001066)

- Business, Enterprise and Edu plans only; an admin must allow agent building.
- Built in ChatGPT → Agents → Create: describe it in the builder chat, or fill name, description,
  instructions and conversation starters; add **Files**, **Skills** (Add skill → Upload) and **Apps**.
- Skills are the open Agent Skills format (a folder with `SKILL.md`, `name` + `description` frontmatter, optional
  `references/`, `scripts/`, `assets/`), uploaded as one zip per skill with a single top-level folder.
- No import file and no create API: setup is copy and upload. So the app makes the copy and uploads trivial.

## The flow

1. **Prompt Bot:** after Enhance, a card: *"Use this every week? Turn it into a ChatGPT agent"* → **Build my
   ChatGPT agent**. **Skills Builder:** describe the task → **Build my ChatGPT agent**. One optional "Add your
   templates or examples" box.
2. Everything runs on the server, no questions: brief (Prompt Bot path) → wait for file analyses → plan skills →
   write skills → write the agent setup → package. One progress panel; the person can leave the page.
3. **Result:** copy buttons for the builder brief, instructions, name and description, conversation starters;
   **Download for ChatGPT** (one zip); a 5-step setup guide; **Also download for Claude** (the current plugin).
4. **Fine-tune (optional):** today's questions, files, skills and naming screens, behind a disclosure. Rebuilding
   after fine-tuning makes a new version.

## The ChatGPT package (`<agent>-chatgpt-v<n>.zip`)

- `README.txt` — the setup steps (plan requirement first).
- `1-paste-into-agent-builder.txt` — a plain-language brief for ChatGPT's builder chat.
- `2-instructions.txt` — the agent's instructions (neutral wording, ≤ 8,000 characters to be safe).
- `3-name-description-starters.txt` — name, one-line description, 3–4 conversation starters.
- `skills/<skill>.zip` — one per skill, each one top-level folder with `SKILL.md` + its files.
- `files/` — the person's original templates and examples, for the agent's Files.

## Changes

- **Wording:** generation prompts and SKILL.md are neutral ("the assistant"), never "Claude"; slash-command
  lines live only in the Claude plugin's `commands/`. UI copy is neutral; the Anthropic data notice stays.
- **Agent setup:** one Opus call after the skills are written (name, description, instructions, builder brief,
  starters), stored on the plugin version (`skill_plugin_versions.agent_setup`, jsonb). A failed call falls back
  to a plain setup built from the brief and the skills, so a build never fails on it.
- **Auto build:** `POST …/skill-jobs/[id]/build` claims the job and runs in `after()`: wait for analyses, plan
  skills if there are none, generate. Same usage units as today (skill_split, plugin_generate).
- **Download:** `format=chatgpt` alongside `plugin` and `share`.

## Out of scope

Connecting apps (Drive, Slack) for the person; scheduling; anything that needs an OpenAI API (none exists for
creating agents).
