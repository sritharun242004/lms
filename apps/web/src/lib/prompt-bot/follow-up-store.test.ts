// Follow-ups are always written as a locked read-merge-write, so a check and an answer saved at the same
// moment can't overwrite each other. Postgres does the locking; these tests pin the read-merge-write.
import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  promptBotSession: { findFirst: vi.fn(), update: vi.fn() },
  promptBotAnswer: { update: vi.fn() },
}));
vi.mock("@/lib/db/prisma", () => ({ prisma: { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } }));

import { applyScoredFollowUps, saveFollowUpAnswer } from "./follow-up-store";

const open = { id: "f1", question: "Which calendar do you use?", options: ["Google"], answer: "" };
const sql = () => (tx.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join("?");

beforeEach(() => {
  vi.clearAllMocks();
  tx.promptBotSession.findFirst.mockResolvedValue({ id: "s1" });
});

describe("applyScoredFollowUps", () => {
  it("merges the check's questions into what is stored at that moment, read under a row lock", async () => {
    // Saved while the check was running: f1 is answered now.
    tx.$queryRaw.mockResolvedValue([{ follow_ups: [{ ...open, answer: "Google" }] }]);
    await applyScoredFollowUps("s1", [{ questionId: "q1", score: 2, reason: "", followUps: [{ question: "Admin access?", options: [] }] }]);
    expect(sql()).toMatch(/FOR UPDATE/);
    const data = tx.promptBotAnswer.update.mock.calls[0][0].data.followUps as { id: string; answer: string; question: string }[];
    expect(data[0]).toEqual({ ...open, answer: "Google" });
    expect(data.map((f) => f.question)).toEqual(["Which calendar do you use?", "Admin access?"]);
  });
});

describe("saveFollowUpAnswer", () => {
  it("saves into the locked row", async () => {
    tx.$queryRaw.mockResolvedValue([{ follow_ups: [open] }]);
    await expect(saveFollowUpAnswer("u1", "s1", "q1", { id: "f1", answer: "Google" })).resolves.toBe(true);
    expect(sql()).toMatch(/FOR UPDATE/);
    expect(tx.promptBotAnswer.update.mock.calls[0][0].data.followUps).toEqual([{ ...open, answer: "Google" }]);
  });

  it("adds back an answered question that a check replaced while it was being answered", async () => {
    tx.$queryRaw.mockResolvedValue([{ follow_ups: [{ id: "f9", question: "Admin access?", options: [], answer: "" }] }]);
    await expect(saveFollowUpAnswer("u1", "s1", "q1", { id: "f1", answer: "Google", question: open.question, options: open.options })).resolves.toBe(true);
    expect(tx.promptBotAnswer.update.mock.calls[0][0].data.followUps.map((f: { id: string }) => f.id)).toEqual(["f9", "f1"]);
  });

  it("refuses another person's session", async () => {
    tx.promptBotSession.findFirst.mockResolvedValue(null);
    await expect(saveFollowUpAnswer("u2", "s1", "q1", { id: "f1", answer: "x" })).resolves.toBe(false);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
});
