/**
 * The setup that sits next to a version's skills: what a person copies into the tool they use (an assistant's
 * instructions, a name, description and conversation starters), plus a brief for ChatGPT's agent builder chat. Written by
 * the model after the skills, from the same task; a plain fallback is built from the task when that call fails,
 * so a build never fails on it.
 */
import type { PerUseInput } from "./types";

export type AgentSetup = {
  name: string;
  description: string;
  instructions: string;
  builderBrief: string;
  starters: string[];
};

/** Kept under ChatGPT's 8,000-character limit for GPT instructions, the closest documented limit. */
export const AGENT_LIMITS = { name: 60, description: 300, instructions: 7_500, builderBrief: 3_000, starter: 120, starters: 4 } as const;

export type AgentSetupInput = {
  title: string;
  description: string;
  outputType: string | null;
  perUse: PerUseInput[];
  skills: { name: string; role: "MAIN" | "SUB"; description: string }[];
  files: { fileName: string }[];
};

export const AGENT_SETUP_SYSTEM = `You write the setup for an AI assistant that does one recurring task, using a set of Agent Skills that were already written for it. The person picks the tool: a ChatGPT workspace agent, Claude, or another assistant that reads skills or custom instructions. They will copy what you write into that tool, upload the skills and files, and start using it. Read <task>, <skills> and <files>, then fill these fields:

- name: 2 to 5 words naming the agent after the job it does, in Title Case (for example "Weekly Feedback Digest").
- description: one sentence saying what the assistant does and for whom.
- instructions: the assistant's instructions, written to it in the second person ("You …"), in plain Markdown with short headings. Cover: the job and the result it hands over; when to use each skill, naming every skill in <skills> exactly and saying the main skill runs the whole job; what to collect at the start of every run (the items in <per_use>, asking only for what the request does not already give); the steps; the output format; the quality bar; what to avoid; and when to stop and ask the person before acting (anything sent, published, deleted or spent). Under 6,000 characters.
- builderBrief: a plain-language brief to paste into ChatGPT's agent builder chat, in the first person ("Build an agent that …"), under 1,500 characters: the job, who uses it, the result, the skills to add by name, the files to upload, and the apps it may need (only ones the task implies, such as Google Drive, Gmail or Slack).
- starters: 3 or 4 conversation starters, each a realistic first message a user sends this agent, under 100 characters.

Rules:
- Use only facts from <task>; never invent company details, names, numbers or tools.
- Write as direct instructions and plain statements. Never use "please" or request phrases such as "could you" or "I would like you to".
- In name, description, instructions and starters, never name a specific tool or product (ChatGPT, Claude or others), plugins, slash commands or file paths; refer to skills by name. Only builderBrief is for ChatGPT.`;

const attr = (s: string) => s.replace(/[<>]/g, "");

export function buildAgentSetupMessage(input: AgentSetupInput): string {
  const perUse = input.perUse.length
    ? input.perUse.map((p) => `- ${attr(p.label)}${p.required ? " (required)" : ""}${p.hint ? `: ${attr(p.hint)}` : ""}`).join("\n")
    : "(none)";
  const skills = input.skills.map((s) => `- ${s.name} (${s.role === "MAIN" ? "main skill, runs the whole job" : "sub-skill"}): ${attr(s.description)}`).join("\n");
  const files = input.files.length ? input.files.map((f) => `- ${attr(f.fileName)}`).join("\n") : "(none)";
  return [
    `<task>\ntitle: ${attr(input.title)}${input.outputType ? `\noutput_type: ${attr(input.outputType)}` : ""}\n\n${input.description.trim()}\n</task>`,
    `<per_use>\n${perUse}\n</per_use>`,
    `<skills>\n${skills}\n</skills>`,
    `<files>\n${files}\n</files>`,
  ].join("\n\n");
}

const clip = (value: unknown, limit: number) => (typeof value === "string" ? value.trim().slice(0, limit) : "");

/** The model's setup, trimmed to the limits; null when a required field is missing. */
export function cleanAgentSetup(raw: unknown): AgentSetup | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const setup: AgentSetup = {
    name: clip(r.name, AGENT_LIMITS.name).replace(/[.!?]+$/, ""),
    description: clip(r.description, AGENT_LIMITS.description),
    instructions: clip(r.instructions, AGENT_LIMITS.instructions),
    builderBrief: clip(r.builderBrief, AGENT_LIMITS.builderBrief),
    starters: (Array.isArray(r.starters) ? r.starters : [])
      .map((s) => clip(s, AGENT_LIMITS.starter))
      .filter(Boolean)
      .slice(0, AGENT_LIMITS.starters),
  };
  return setup.name && setup.description && setup.instructions && setup.builderBrief ? setup : null;
}

/** A plain setup built from the task alone, used when the model's setup can't be had. */
export function fallbackAgentSetup(input: AgentSetupInput): AgentSetup {
  const main = input.skills.find((s) => s.role === "MAIN");
  const subs = input.skills.filter((s) => s.role === "SUB");
  const perUse = input.perUse.map((p) => `- ${p.label}${p.hint ? `: ${p.hint}` : ""}`);
  const instructions = [
    `You do this recurring task: ${input.title}.`,
    "",
    "## The task",
    input.description.trim(),
    "",
    "## Skills",
    ...(main ? [`- ${main.name}: runs the whole job; use it for every request. ${main.description}`] : []),
    ...subs.map((s) => `- ${s.name}: ${s.description}`),
    ...(perUse.length ? ["", "## At the start of every run", "Collect these, asking only for what the request doesn't already give:", ...perUse] : []),
    "",
    "## Before acting",
    "Ask the person before anything is sent, published, deleted or spent.",
  ].join("\n");
  return {
    name: input.title.slice(0, AGENT_LIMITS.name),
    description: `Does this task the same way every time: ${input.title}.`.slice(0, AGENT_LIMITS.description),
    instructions: instructions.slice(0, AGENT_LIMITS.instructions),
    builderBrief: [
      `Build an agent that does this task: ${input.title}.`,
      `Add these skills: ${input.skills.map((s) => s.name).join(", ")}.`,
      ...(input.files.length ? [`Upload these files: ${input.files.map((f) => f.fileName).join(", ")}.`] : []),
    ]
      .join(" ")
      .slice(0, AGENT_LIMITS.builderBrief),
    starters: [`Run ${input.title} for this week`, "Here is what I need this time:"],
  };
}
