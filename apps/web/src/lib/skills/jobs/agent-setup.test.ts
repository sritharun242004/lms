import { describe, expect, it } from "vitest";
import { AGENT_LIMITS, AGENT_SETUP_SYSTEM, buildAgentSetupMessage, cleanAgentSetup, fallbackAgentSetup, type AgentSetupInput } from "./agent-setup";

const input: AgentSetupInput = {
  title: "Weekly Feedback Digest",
  description: "Every Monday I turn last week's workshop feedback into a one-page email for team leads.",
  outputType: "email",
  perUse: [{ label: "Week", hint: "e.g. 12–16 May", required: true }],
  skills: [
    { name: "feedback-digest", role: "MAIN", description: "Runs the whole digest." },
    { name: "feedback-themes", role: "SUB", description: "Finds recurring themes." },
  ],
  files: [{ fileName: "digest-template.docx" }],
};

describe("agent setup", () => {
  it("asks for a setup any tool can use, in direct words, with only the builder brief for ChatGPT", () => {
    expect(AGENT_SETUP_SYSTEM).toMatch(/The person picks the tool/);
    expect(AGENT_SETUP_SYSTEM).toMatch(/Never use "please"/);
    expect(AGENT_SETUP_SYSTEM).toMatch(/never name a specific tool or product[\s\S]*Only builderBrief is for ChatGPT/);
    expect(AGENT_SETUP_SYSTEM).toMatch(/naming every skill in <skills> exactly/);
  });

  it("gives the model the task, the per-use inputs, every skill and the files", () => {
    const message = buildAgentSetupMessage(input);
    expect(message).toContain("title: Weekly Feedback Digest\noutput_type: email");
    expect(message).toContain("- Week (required): e.g. 12–16 May");
    expect(message).toContain("- feedback-digest (main skill, runs the whole job): Runs the whole digest.");
    expect(message).toContain("- digest-template.docx");
  });

  it("trims a reply to the limits and rejects one missing a required field", () => {
    const setup = cleanAgentSetup({
      name: " Weekly Feedback Digest. ",
      description: "Turns feedback into a digest.",
      instructions: "x".repeat(AGENT_LIMITS.instructions + 50),
      builderBrief: "Build an agent that …",
      starters: ["One", "", "Two", "Three", "Four", "Five"],
    });
    expect(setup?.name).toBe("Weekly Feedback Digest");
    expect(setup?.instructions).toHaveLength(AGENT_LIMITS.instructions);
    expect(setup?.starters).toEqual(["One", "Two", "Three", "Four"]);
    expect(cleanAgentSetup({ name: "X", description: "", instructions: "y", builderBrief: "z", starters: [] })).toBeNull();
    expect(cleanAgentSetup("nonsense")).toBeNull();
  });

  it("builds a usable plain setup from the task alone", () => {
    const setup = fallbackAgentSetup(input);
    expect(setup.name).toBe("Weekly Feedback Digest");
    expect(setup.instructions).toContain("- feedback-digest: runs the whole job");
    expect(setup.instructions).toContain("- Week: e.g. 12–16 May");
    expect(setup.builderBrief).toContain("Add these skills: feedback-digest, feedback-themes.");
    expect(setup.builderBrief).toContain("Upload these files: digest-template.docx.");
    expect(setup.starters.length).toBeGreaterThan(0);
    expect(JSON.stringify(setup)).not.toMatch(/Claude|please/i);
  });
});
