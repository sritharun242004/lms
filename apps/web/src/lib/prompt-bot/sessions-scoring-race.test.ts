// A quick answer saved while a check is running must survive the check's write.
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  sessionFindFirst: vi.fn(),
  matrixFindMany: vi.fn(),
  answerFindMany: vi.fn(),
  answerCreateMany: vi.fn(),
  answerUpdate: vi.fn((args: unknown) => args),
  sessionUpdate: vi.fn((args: unknown) => args),
  transaction: vi.fn(async (ops: unknown[]) => ops),
  scoreQuestions: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: {
    promptBotSession: { findFirst: m.sessionFindFirst, update: m.sessionUpdate },
    promptMatrix: { findMany: m.matrixFindMany },
    promptBotAnswer: { findMany: m.answerFindMany, createMany: m.answerCreateMany, update: m.answerUpdate },
    $transaction: m.transaction,
  },
}));
vi.mock("@/lib/ai/claude", () => ({ scoreQuestions: m.scoreQuestions }));
vi.mock("@/lib/ai/usage", () => ({ consumeAiUsage: vi.fn() }));

import { runScoring } from "./sessions";

const openFollowUp = { id: "f1", question: "Which calendar do you use?", options: ["Google"], answer: "" };

beforeEach(() => {
  vi.clearAllMocks();
  m.matrixFindMany.mockResolvedValue([
    { id: "m1", slug: "core", name: "Design Think", questions: [{ id: "q1", text: "What is needed?", guidance: "g", order: 1 }] },
  ]);
  // Page load: the follow-up is still open.
  m.sessionFindFirst.mockResolvedValue({
    id: "s1",
    title: "t",
    basePrompt: "Calendar AI",
    scoreRevision: 0,
    answers: [{ questionId: "q1", answer: "", score: 1, reason: null, notRelevant: false, followUps: [openFollowUp] }],
    enhancements: [],
  });
  // While Claude scores, the person answers it; the re-read just before writing sees that.
  m.answerFindMany.mockResolvedValue([{ questionId: "q1", followUps: [{ ...openFollowUp, answer: "Google" }] }]);
  m.scoreQuestions.mockResolvedValue([{ questionId: "q1", score: 2, reason: "Better", followUps: [{ question: "Admin access?", options: [] }] }]);
});

describe("runScoring", () => {
  it("keeps a follow-up answer saved during the check, with its id", async () => {
    await runScoring("s1", "u1", 1);
    const update = m.answerUpdate.mock.calls[0][0] as { data: { followUps: { id: string; question: string; answer: string }[] } };
    expect(update.data.followUps[0]).toEqual({ ...openFollowUp, answer: "Google" });
    expect(update.data.followUps.map((f) => f.question)).toEqual(["Which calendar do you use?", "Admin access?"]);
  });
});
