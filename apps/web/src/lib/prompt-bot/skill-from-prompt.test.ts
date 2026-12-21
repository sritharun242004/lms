import { beforeEach, describe, expect, it, vi } from "vitest";

const { sessionFind, jobCreate, jobFind, jobUpdate, enhanceTaskBrief, nameTask, consumeAiUsage, isAiConfigured, generateQuestionsForTask } = vi.hoisted(() => ({
  generateQuestionsForTask: vi.fn(),
  nameTask: vi.fn(),
  jobUpdate: vi.fn(),
  sessionFind: vi.fn(),
  jobCreate: vi.fn(),
  jobFind: vi.fn(),
  enhanceTaskBrief: vi.fn(),
  consumeAiUsage: vi.fn(),
  isAiConfigured: vi.fn(() => true),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: { promptBotSession: { findFirst: sessionFind }, skillJob: { create: jobCreate, findFirst: jobFind, update: jobUpdate } },
}));
vi.mock("@/lib/ai/claude", () => ({ enhanceTaskBrief, nameTask }));
vi.mock("@/lib/ai/usage", () => ({ consumeAiUsage }));
vi.mock("@/lib/ai/config", () => ({ isAiConfigured }));
vi.mock("@/lib/skills/jobs/task-questions", () => ({ generateQuestionsForTask }));

import { composePromptContext, contextHash, refreshSkillBrief, shortTitle, skillBriefStatus, startSkillFromPrompt } from "./skill-from-prompt";
import type { SessionView } from "./sessions";

const view: SessionView = {
  id: "s1",
  title: "Calendar assistant",
  basePrompt: "I want an AI to manage my calendar.",
  scoreRevision: 1,
  latestEnhancement: { version: 1, content: "## Persona\n…", createdAt: "2026-12-19T00:00:00.000Z" },
  matrices: [
    {
      id: "m1",
      slug: "core",
      name: "Design Think",
      kind: "CORE",
      questions: [
        { id: "q1", text: "Why are we doing this?", guidance: "", order: 1 },
        { id: "q2", text: "What is needed to do this?", guidance: "", order: 4 },
        { id: "q3", text: "Who is the target audience?", guidance: "", order: 3 },
        { id: "q4", text: "Where will it be published?", guidance: "", order: 9 },
      ],
    },
  ],
  answers: [
    { questionId: "q1", answer: "I miss two client meetings a month.", score: 3, reason: null, notRelevant: false },
    {
      questionId: "q2",
      answer: "",
      score: 2,
      reason: null,
      notRelevant: false,
      followUps: [
        { id: "f1", question: "Which calendar do you use?", options: ["Google"], answer: "Google Calendar" },
        { id: "f2", question: "Admin access?", options: [], answer: "" },
      ],
    },
    { questionId: "q3", answer: "", score: 0, reason: null, notRelevant: false },
    { questionId: "q4", answer: "Somewhere", score: 0, reason: null, notRelevant: true },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  isAiConfigured.mockReturnValue(true);
});

describe("composePromptContext", () => {
  it("keeps the prompt and every answered topic with its quick answers, and skips empty or not-relevant ones", () => {
    const text = composePromptContext(view);
    expect(text.startsWith("I want an AI to manage my calendar.")).toBe(true);
    expect(text).toContain("**Why are we doing this?**\nI miss two client meetings a month.");
    expect(text).toContain("**What is needed to do this?**\nWhich calendar do you use? Google Calendar");
    expect(text).not.toContain("Admin access?");
    expect(text).not.toContain("Who is the target audience?");
    expect(text).not.toContain("Where will it be published?");
  });
});

describe("startSkillFromPrompt", () => {
  it("creates a linked task whose brief is written from the prompt's context", async () => {
    sessionFind.mockResolvedValue({ id: "s1", skillJob: null });
    nameTask.mockResolvedValue("Calendar assistant");
    enhanceTaskBrief.mockResolvedValue("## Purpose\nI keep my calendar under control.");
    jobCreate.mockResolvedValue({ id: "j1" });

    await expect(startSkillFromPrompt(view, "u1")).resolves.toEqual({ jobId: "j1", created: true });
    expect(consumeAiUsage).toHaveBeenCalledWith("u1", "skill_enhance");
    expect(enhanceTaskBrief.mock.calls[0][0]).toContain("Which calendar do you use? Google Calendar");
    expect(jobCreate).toHaveBeenCalledWith({
      data: {
        userId: "u1",
        title: "Calendar assistant",
        description: "## Purpose\nI keep my calendar under control.",
        sourceSessionId: "s1",
        sourceContextHash: contextHash(composePromptContext(view)),
      },
      select: { id: true },
    });
  });

  it("reopens the existing task instead of making a second one", async () => {
    sessionFind.mockResolvedValue({ id: "s1", skillJob: { id: "j9" } });
    await expect(startSkillFromPrompt(view, "u1")).resolves.toEqual({ jobId: "j9", created: false });
    expect(jobCreate).not.toHaveBeenCalled();
    expect(enhanceTaskBrief).not.toHaveBeenCalled();
  });

  it("falls back to the plain context when the brief writer fails, so the flow never blocks", async () => {
    sessionFind.mockResolvedValue({ id: "s1", skillJob: null });
    enhanceTaskBrief.mockRejectedValue(new Error("down"));
    jobCreate.mockResolvedValue({ id: "j2" });
    await startSkillFromPrompt(view, "u1");
    expect(jobCreate.mock.calls[0][0].data.description).toBe(composePromptContext(view));
  });

  it("opens the task another click created at the same moment", async () => {
    sessionFind.mockResolvedValue({ id: "s1", skillJob: null });
    enhanceTaskBrief.mockResolvedValue("brief");
    jobCreate.mockRejectedValue(new Error("Unique constraint failed"));
    jobFind.mockResolvedValue({ id: "j3" });
    await expect(startSkillFromPrompt(view, "u1")).resolves.toEqual({ jobId: "j3", created: false });
  });

  it("refuses a prompt that isn't the caller's", async () => {
    sessionFind.mockResolvedValue(null);
    await expect(startSkillFromPrompt(view, "u2")).resolves.toBeNull();
  });
});

describe("refreshSkillBrief", () => {
  it("rewrites the brief from the prompt as it is now and records what it was written from", async () => {
    jobFind.mockResolvedValue({ id: "j1", title: "Calendar assistant", questionsGeneratedAt: null });
    enhanceTaskBrief.mockResolvedValue("## Purpose\nUpdated.");
    await expect(refreshSkillBrief(view, "u1")).resolves.toEqual({ jobId: "j1" });
    // suggestedAt cleared: the skills were planned from the old brief, so the next build plans them again.
    expect(jobUpdate).toHaveBeenCalledWith({
      where: { id: "j1" },
      data: { description: "## Purpose\nUpdated.", sourceContextHash: contextHash(composePromptContext(view)), suggestedAt: null },
    });
  });

  it("rewrites the task's questions for the new brief when it has some, and a failed rewrite never blocks", async () => {
    jobFind.mockResolvedValue({ id: "j1", title: "Calendar assistant", questionsGeneratedAt: new Date() });
    enhanceTaskBrief.mockResolvedValue("## Purpose\nUpdated.");
    generateQuestionsForTask.mockRejectedValueOnce(new Error("limit"));
    await expect(refreshSkillBrief(view, "u1")).resolves.toEqual({ jobId: "j1" });
    expect(generateQuestionsForTask).toHaveBeenCalledWith("j1", "u1");
  });

  it("keeps the current brief when the rewrite fails, and passes the reason on", async () => {
    jobFind.mockResolvedValue({ id: "j1", title: "Calendar assistant" });
    const limit = new Error("Daily limit reached");
    consumeAiUsage.mockRejectedValueOnce(limit);
    await expect(refreshSkillBrief(view, "u1")).rejects.toMatchObject({ name: "BriefRewriteError", cause: limit });
    expect(jobUpdate).not.toHaveBeenCalled();
  });

  it("reports the brief as out of date only when the prompt changed since it was written", async () => {
    jobFind.mockResolvedValue({ id: "j1", sourceContextHash: contextHash(composePromptContext(view)) });
    await expect(skillBriefStatus(view, "u1")).resolves.toEqual({ jobId: "j1", stale: false });
    jobFind.mockResolvedValue({ id: "j1", sourceContextHash: "older" });
    await expect(skillBriefStatus(view, "u1")).resolves.toEqual({ jobId: "j1", stale: true });
  });

  it("does nothing when the prompt has no skill", async () => {
    jobFind.mockResolvedValue(null);
    await expect(refreshSkillBrief(view, "u1")).resolves.toBeNull();
    expect(jobUpdate).not.toHaveBeenCalled();
  });
});

describe("task title", () => {
  it("names the task briefly, falling back to the prompt's first line cut at a word", async () => {
    sessionFind.mockResolvedValue({ id: "s1", skillJob: null });
    enhanceTaskBrief.mockResolvedValue("brief");
    jobCreate.mockResolvedValue({ id: "j1" });
    nameTask.mockResolvedValue("Calendar Invite Triage");
    await startSkillFromPrompt(view, "u1");
    expect(jobCreate.mock.calls[0][0].data.title).toBe("Calendar Invite Triage");

    nameTask.mockRejectedValue(new Error("down"));
    await startSkillFromPrompt({ ...view, title: "I want to build an ai to manage my calendar. I get too many invites, scheduling" }, "u1");
    expect(jobCreate.mock.calls[1][0].data.title).toBe("I want to build an ai to manage my calendar");
  });

  it("cuts long first lines at a word boundary", () => {
    expect(shortTitle("Weekly report.")).toBe("Weekly report");
    expect(shortTitle("I want to build an ai to manage my calendar. I get too many invites")).toBe("I want to build an ai to manage my calendar");
    expect(shortTitle("Prepare the monthly board pack for the leadership team every first Monday")).toBe("Prepare the monthly board pack for the…");
  });
});
