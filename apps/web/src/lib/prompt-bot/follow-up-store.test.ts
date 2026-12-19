// Every write to a prompt's answers locks the session row first, then its answer rows by question id, so
// checks and saves run one after the other. Postgres does the locking; these tests pin the order and the
// read-merge-write.
import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  promptBotSession: { update: vi.fn() },
  promptBotAnswer: { update: vi.fn() },
}));
vi.mock("@/lib/db/prisma", () => ({ prisma: { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } }));

import { applyCheck, saveFollowUpAnswer } from "./follow-up-store";

const open = { id: "11111111-1111-4111-8111-111111111111", question: "Which calendar do you use?", options: ["Google"], answer: "" };
const sqlOf = (call: number) => (tx.$queryRaw.mock.calls[call][0] as TemplateStringsArray).join("?");

beforeEach(() => vi.clearAllMocks());

describe("applyCheck", () => {
  it("locks the session, then the answers in question order, and writes scores, follow-ups and revision together", async () => {
    tx.$queryRaw
      .mockResolvedValueOnce([{ score_revision: 4 }])
      // Saved while the check was running: the open question is answered now.
      .mockResolvedValueOnce([{ question_id: "q1", follow_ups: [{ ...open, answer: "Google" }] }]);
    const applied = await applyCheck("s1", "u1", [{ questionId: "q1", score: 2, reason: "Better", followUps: [{ question: "Admin access?", options: [] }] }], new Date(0), 5);

    expect(applied).toBe(true);
    expect(sqlOf(0)).toMatch(/prompt_bot_sessions[\s\S]*FOR UPDATE/);
    expect(sqlOf(1)).toMatch(/ORDER BY "question_id" FOR UPDATE/);
    const data = tx.promptBotAnswer.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ score: 2, reason: "Better" });
    expect(data.followUps[0]).toEqual({ ...open, answer: "Google" });
    expect(data.followUps.map((f: { question: string }) => f.question)).toEqual(["Which calendar do you use?", "Admin access?"]);
    expect(tx.promptBotSession.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { scoreRevision: 5 } });
  });

  it("writes nothing when a newer check got there first", async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ score_revision: 9 }]);
    await expect(applyCheck("s1", "u1", [{ questionId: "q1", score: 1, reason: "" }], new Date(0), 5)).resolves.toBe(false);
    expect(tx.promptBotAnswer.update).not.toHaveBeenCalled();
    expect(tx.promptBotSession.update).not.toHaveBeenCalled();
  });
});

describe("saveFollowUpAnswer", () => {
  it("locks the session then the answer row, and saves in place", async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: "s1" }]).mockResolvedValueOnce([{ follow_ups: [open] }]);
    await expect(saveFollowUpAnswer("u1", "s1", "q1", { id: open.id, answer: "Google" })).resolves.toBe("saved");
    expect(sqlOf(0)).toMatch(/prompt_bot_sessions[\s\S]*FOR UPDATE/);
    expect(sqlOf(1)).toMatch(/prompt_bot_answers[\s\S]*FOR UPDATE/);
    expect(tx.promptBotAnswer.update.mock.calls[0][0].data.followUps).toEqual([{ ...open, answer: "Google" }]);
  });

  it("refuses another person's session", async () => {
    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(saveFollowUpAnswer("u2", "s1", "q1", { id: open.id, answer: "x" })).resolves.toBe("missing");
    expect(tx.promptBotAnswer.update).not.toHaveBeenCalled();
  });

  it("reports a topic with no room left", async () => {
    const full = Array.from({ length: 8 }, (_, i) => ({ id: `a${i}`, question: `Q${i}?`, options: [], answer: `A${i}` }));
    tx.$queryRaw.mockResolvedValueOnce([{ id: "s1" }]).mockResolvedValueOnce([{ follow_ups: full }]);
    await expect(saveFollowUpAnswer("u1", "s1", "q1", { id: open.id, answer: "Yes", question: "New?" })).resolves.toBe("full");
  });
});
