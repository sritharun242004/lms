import { describe, expect, it } from "vitest";
import { buildEnhanceMessage, buildScoringText, ENHANCE_SYSTEM, FOLLOW_UP_RULE, INSTRUCTIONS_VERSION, type PromptQuestionContext } from "./instructions";

const questions: PromptQuestionContext[] = [
  { id: "q1", text: "Why are we doing this?", guidance: "Reason", answer: "To win a client", score: 3, notRelevant: false },
  { id: "q2", text: "Who is the target audience?", guidance: "Audience", answer: "", score: 1, notRelevant: false },
  { id: "q3", text: "Where will this image be published?", guidance: "Channel", answer: "", score: 0, notRelevant: true },
];

describe("prompt bot instructions", () => {
  it("scores the base prompt together with every relevant answer", () => {
    const text = buildScoringText("Write a cold email", questions);
    expect(text).toContain("Write a cold email");
    expect(text).toContain("Why are we doing this?\nTo win a client");
    expect(text).not.toContain("Where will this image be published?");
  });

  it("lists answered context and unanswered gaps, excluding not-relevant questions", () => {
    const message = buildEnhanceMessage("Write a cold email", questions);
    expect(message).toContain("<basic_prompt>\nWrite a cold email\n</basic_prompt>");
    expect(message).toContain("To win a client");
    expect(message).toMatch(/<gaps>[\s\S]*Who is the target audience\?[\s\S]*<\/gaps>/);
    expect(message).not.toContain("Where will this image be published?");
  });

  const rule = (heading: string) => ENHANCE_SYSTEM.split("\n").find((line) => line.startsWith(`- ## ${heading}:`))!;

  it("asks for the six Elements of LLM Prompts in order, Persona, Context, Output Expectations and Iteration Request always", () => {
    const order = ["Persona", "Context", "Data", "Output Expectations", "Iteration Request", "Examples"];
    const positions = order.map((h) => ENHANCE_SYSTEM.indexOf(`## ${h}\n`));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(ENHANCE_SYSTEM).toMatch(/Always include ## Persona, ## Context, ## Output Expectations and ## Iteration Request/);
    expect(ENHANCE_SYSTEM).toMatch(/## Examples only when the person gave a template, sample or style/);
    expect(ENHANCE_SYSTEM).toMatch(/Use no other headings/);
    for (const legacy of ["## Data/Details", "## Plan", "## Instructions", "## Output expectations", "## Iteration request"]) {
      expect(ENHANCE_SYSTEM).not.toContain(legacy);
    }
  });

  it("writes elaborate prose: a specific expert persona, rich first-person context with bold key facts, inline-numbered details", () => {
    expect(ENHANCE_SYSTEM).toMatch(/flowing, natural prose paragraphs/);
    expect(rule("Persona")).toMatch(/seniority, years of experience/);
    expect(rule("Persona")).toMatch(/role-play/);
    expect(rule("Context")).toMatch(/first person plural/);
    expect(rule("Context")).toMatch(/all the facts/);
    expect(rule("Context")).toMatch(/key facts in \*\*bold\*\*/);
    expect(rule("Data")).toMatch(/inline numbering/);
    expect(rule("Data")).toMatch(/1\) … 2\) …/);
    expect(ENHANCE_SYSTEM).toMatch(/250-600 words/);
  });

  it("never invents facts about the person, and never leaves placeholders or a missing-details list", () => {
    expect(ENHANCE_SYSTEM).toMatch(/Never invent facts, numbers, names[^\n]*about the person, their organisation/);
    expect(ENHANCE_SYSTEM).toMatch(/Persona's expertise is the only invented detail allowed/);
    expect(rule("Persona")).toMatch(/must not state anything about the person or their organisation that the input does not give/);
    expect(ENHANCE_SYSTEM).toMatch(/Never write placeholders, blanks or brackets/);
    expect(ENHANCE_SYSTEM).toMatch(/never add a "Missing details" list/);
    expect(ENHANCE_SYSTEM).toMatch(/no preamble/i);
  });

  it("states the deliverable, format, tone and audience in a warm, direct ask", () => {
    const out = rule("Output Expectations");
    expect(out).toMatch(/format/);
    expect(out).toMatch(/tone and style/);
    expect(out).toMatch(/stating the deliverable directly/);
    expect(out).toMatch(/never as a request/);
  });

  it("is ready to run: asks nothing again, reads follow-up answers, and leaves incomplete topics out", () => {
    expect(ENHANCE_SYSTEM).toMatch(/ready to run as-is/);
    expect(ENHANCE_SYSTEM).toMatch(/follow-up questions on each topic, in our app, so the prompt never asks them anything again/);
    expect(ENHANCE_SYSTEM).toMatch(/treat them as part of that answer/);
    expect(ENHANCE_SYSTEM).toMatch(/Never tell the AI to ask the person clarifying questions, to wait for answers, or to confirm a plan/);
    const it2 = rule("Iteration Request");
    expect(it2).toMatch(/<gaps> lists the Design Think topics not yet fully answered\. Use whatever the person did write about them in <answers>; leave out only what they did not say/);
    expect(it2).toMatch(/Never fill it with invented details or working assumptions, and never ask about it/);
    expect(ENHANCE_SYSTEM).not.toMatch(/each assumption/);
    expect(it2).toMatch(/start on the deliverable straight away without asking questions first/);
    expect(it2).toMatch(/"Begin with step 1\."/);
    expect(it2).not.toMatch(/assume …/);
    expect(it2).not.toMatch(/wait for the answers/);
  });

  it("asks the scorer for one or two concrete follow-ups per incomplete topic, never repeating what was said", () => {
    expect(FOLLOW_UP_RULE).toMatch(/below 3/);
    expect(FOLLOW_UP_RULE).toMatch(/one or two follow-up questions/);
    expect(FOLLOW_UP_RULE).toMatch(/up to four likely short answers as options/);
    expect(FOLLOW_UP_RULE).toMatch(/Never ask for something the person has already said/);
    expect(FOLLOW_UP_RULE).toMatch(/scored 3, return an empty followUps list/);
  });

  it("puts examples in only when a template, sample or style was given", () => {
    expect(rule("Examples")).toMatch(/only when a template, sample or style was given/);
  });

  it("writes the plan as numbered steps from the plan answer, or writes a sensible one to run straight away", () => {
    const plan = rule("Iteration Request");
    expect(plan).toMatch(/numbered list/);
    expect(plan).toMatch(/What is the systematic plan to work on this\?/);
    expect(plan).toMatch(/write a sensible plan from the rest of the input/);
    expect(plan).not.toMatch(/confirm it with the user/);
  });

  it("writes direct instructions: no 'please' and no repeated request phrases anywhere", () => {
    expect(ENHANCE_SYSTEM).toMatch(/Never use "please"/);
    expect(ENHANCE_SYSTEM).toMatch(/"help me", "help us", "I would like you to", "could you", "can you" or "I want you to"/);
    expect(ENHANCE_SYSTEM).toMatch(/say what is needed once/);
    // The instructions' own examples never model a request.
    expect(ENHANCE_SYSTEM).not.toMatch(/\("Please/);
  });

  it("versions the instructions", () => {
    expect(INSTRUCTIONS_VERSION).toBe("prompt-bot-v9");
  });
});
