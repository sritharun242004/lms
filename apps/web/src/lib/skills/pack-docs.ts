export type ReadmeInput = {
  title: string;
  description: string;
  role: string | null;
  skills: { name: string; purpose: string; version?: number }[];
  /** True when any skill bundles original files under assets/. */
  hasAssets: boolean;
};

/** README.md at the pack root (spec: Versions and Downloads). Used for task packs and legacy packs. */
export function renderReadme(input: ReadmeInput): string {
  return [
    `# ${input.title}`,
    "",
    "Agent Skills built with Prompt Bot's Skills Builder.",
    "",
    "## What this task is",
    "",
    input.description.trim(),
    ...(input.role ? ["", `Role: ${input.role}`] : []),
    "",
    "## Skills in this pack",
    "",
    ...input.skills.map((s) => `- \`${s.name}\`${s.version ? ` (v${s.version})` : ""}: ${s.purpose}`),
    "",
    "## Install",
    "",
    "### Claude.ai / Claude Desktop",
    "",
    "First turn on Settings → Capabilities → Create and edit files (skills need it). Then open Plugins → Add → Upload plugin and upload each zip from `upload-to-claude/` (one skill per upload). It appears in your plugins as a Skill · By you.",
    "",
    "## Use it",
    "",
    "Just ask Claude for the task in your own words and attach your latest files — Claude picks the skill up automatically from its description. To be sure, name it: \"Use my <skill> skill\". In Claude Code you can also type `/<skill>`.",
    "",
    "### Claude Code",
    "",
    "Copy `skills/<skill>` into `~/.claude/skills/` (personal) or `.claude/skills/` (one project).",
    "",
    "### Other tools that support Agent Skills",
    "",
    "Copy each `skills/<skill>` folder into that tool's skills folder, as its documentation describes.",
    "",
    "## Before you run anything",
    "",
    "Review any files in `scripts/` before running them.",
    "",
    ...(input.hasAssets
      ? ["## About the files in assets/", "", "These are your original files, included so the skill can reuse your templates.", ""]
      : []),
  ].join("\n");
}

export type PluginReadmeInput = {
  name: string;
  displayName: string;
  description: string;
  version: string;
  skills: { name: string; role: "MAIN" | "SUB"; purpose: string }[];
  hasAssets: boolean;
};

/** Table cells: one line, no pipes. */
const cell = (value: string) => value.replace(/\s+/g, " ").replace(/\|/g, "/").trim();

/** README.md of the share zip (plugins spec, Plugin Zip Layout): what the plugin is, each skill and how to call it, install. */
export function renderPluginReadme(input: PluginReadmeInput): string {
  const rows = input.skills.map((s) => {
    const role = s.role === "MAIN" ? "Main: runs the whole job, using every sub-skill" : "Sub-skill: use alone for just this part";
    return `| \`${s.name}\` | ${role} | ${cell(s.purpose)} | "use ${s.name} on this…" | \`/${input.name}:${s.name}\` |`;
  });
  const example = input.skills.find((s) => s.role === "SUB")?.name ?? input.skills[0]?.name ?? "skill";
  return [
    `# ${input.displayName}`,
    "",
    `A Claude plugin built with Prompt Bot's Skills Builder (plugin id \`${input.name}\`, version ${input.version}).`,
    "",
    input.description.trim(),
    "",
    "## Skills in this plugin",
    "",
    "| Skill | Role | When to use it | In Claude chat, say | In Claude Code or Cowork, type |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
    "",
    "## Install",
    "",
    "### Claude.ai / Claude Desktop",
    "",
    `First turn on Settings → Capabilities → Create and edit files. Then open Plugins → Add → Upload plugin and choose \`upload-to-claude/${input.name}.zip\`. It shows as **${cell(input.displayName)}**.`,
    "",
    `In chat, ask for a skill by name, for example "use ${example} on this". In Claude Code or Cowork, type \`/${input.name}:${example}\`.`,
    "",
    "### Claude Code",
    "",
    `Copy the \`plugin/${input.name}\` folder somewhere stable and add it as a local plugin, or copy each \`skills/<skill>\` folder into \`~/.claude/skills/\`.`,
    "",
    "## Before you run anything",
    "",
    "Review any files in `scripts/` before running them.",
    "",
    ...(input.hasAssets
      ? ["## About the files in assets/", "", "These are your original files, included so the skills can reuse your templates.", ""]
      : []),
  ].join("\n");
}

/** The skills package's file names; the README, the app's steps and the zip all use these. */
export const SKILLS_PACKAGE_FILES = {
  instructions: "instructions.txt",
  builderBrief: "chatgpt-agent-builder-brief.txt",
  details: "name-description-starters.txt",
} as const;

/**
 * The skills package's README: plain text, what's inside, then short steps for ChatGPT, Claude and any other
 * tool, so the person picks where to use the skills. ChatGPT workspace agents need Business, Enterprise or Edu
 * with agent building allowed by an admin (help.openai.com 20001143, Dec 2026).
 */
export function renderSkillsReadme(setup: { name: string; description: string }, skills: string[], files: string[]): string {
  const F = SKILLS_PACKAGE_FILES;
  const lines = [
    setup.name,
    "=".repeat(Math.min(setup.name.length, 60)),
    setup.description,
    "",
    "What's inside",
    "",
    `- skills/: one zip per skill (${skills.length}): ${skills.join(", ")}. The first is the main skill and runs the whole job.`,
    `- ${F.instructions}: instructions for the assistant that uses these skills.`,
    `- ${F.details}: a name, a one-line description and first messages to try.`,
    `- ${F.builderBrief}: a brief for ChatGPT's agent builder.`,
    ...(files.length ? [`- files/: your templates and examples (${files.length}): ${files.join(", ")}.`] : []),
    "",
    "Use them in ChatGPT (workspace agent)",
    "",
    "Needs ChatGPT Business, Enterprise or Edu, with agent building turned on by your workspace admin.",
    "1. In ChatGPT, open Agents and choose Create.",
    `2. Paste ${F.builderBrief} into the builder chat and send it.`,
    `3. In the agent's settings, replace the Instructions with ${F.instructions}, and set the name, description and conversation starters from ${F.details}.`,
    "4. Under Skills, choose Add skill, then Upload, once for each zip in skills/.",
    ...(files.length ? ["5. Under Files, upload everything in files/."] : []),
    "",
    "Use them in Claude",
    "",
    "1. In Claude, open Settings, then Capabilities, and turn on Create and edit files and Skills.",
    "2. Under Skills, choose Upload skill, once for each zip in skills/.",
    "3. Ask for the task in your own words and attach your latest files; Claude picks the skills up on its own.",
    "(The app also offers a Claude plugin download that installs every skill in one upload.)",
    "",
    "Use them in another tool",
    "",
    "Tools that read Agent Skills (a folder with SKILL.md) take the zips in skills/ as they are. For a tool without",
    `skills, paste ${F.instructions} as its custom or system instructions and attach the files in files/.`,
    "",
  ];
  return lines.join("\n");
}
