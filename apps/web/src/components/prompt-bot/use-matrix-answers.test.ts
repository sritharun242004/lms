/** @vitest-environment jsdom */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import { useMatrixAnswers } from "./use-matrix-answers";

const ok = <T>(data: T) => Promise.resolve({ ok: true as const, data });
const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => vi.useRealTimers());

describe("useMatrixAnswers", () => {
  it("keeps a quick answer exactly as typed, trailing space included, when a check reply lands", async () => {
    const followUps = [{ id: "f1", question: "Which calendar?", options: [], answer: "" }];
    const initial = [{ questionId: "q1", answer: "x", score: 1, reason: "Vague", notRelevant: false, followUps }];
    let reply: (v: unknown) => void = () => {};
    const score = vi.fn(() => new Promise((r) => (reply = r)));
    const { result } = renderHook(() =>
      useMatrixAnswers({
        initialAnswers: initial,
        initialRevision: 0,
        saveAnswer: vi.fn(() => ok({ saved: true })),
        saveFollowUp: vi.fn(() => ok({ saved: true })),
        score: score as never,
      }),
    );
    let checking!: Promise<void>;
    act(() => {
      checking = result.current.check();
    });
    await tick(0);
    act(() => result.current.updateFollowUp("q1", "f1", "I use "));
    await act(async () => {
      reply({ ok: true, data: { applied: true, revision: 1, answers: [{ ...initial[0], score: 2, followUps }] } });
      await checking;
    });
    expect(result.current.answerFor("q1").followUps?.[0].answer).toBe("I use ");
  });

  it("saves a follow-up answer and marks its topic for checking, keeping it when the check replies", async () => {
    const saveFollowUp = vi.fn(() => ok({ saved: true }));
    const followUps = [{ id: "f1", question: "Which calendar?", options: ["Google"], answer: "" }];
    const initial = [{ questionId: "q1", answer: "Too many invites", score: 1, reason: "Vague", notRelevant: false, followUps }];
    const score = vi.fn(() =>
      ok({ applied: true, revision: 1, answers: [{ ...initial[0], score: 2, reason: "Better", followUps: [{ ...followUps[0], answer: "Google" }] }] }),
    );
    const { result } = renderHook(() =>
      useMatrixAnswers({ initialAnswers: initial, initialRevision: 0, saveAnswer: vi.fn(() => ok({ saved: true })), saveFollowUp, score }),
    );
    expect(result.current.isChanged("q1")).toBe(false);

    act(() => result.current.updateFollowUp("q1", "f1", "Google"));
    expect(result.current.answerFor("q1").followUps?.[0].answer).toBe("Google");
    expect(result.current.isChanged("q1")).toBe(true);
    await tick(600);
    expect(saveFollowUp).toHaveBeenCalledWith("q1", followUps[0], "Google", {});

    await act(async () => {
      await result.current.check();
    });
    expect(result.current.answerFor("q1").score).toBe(2);
    expect(result.current.answerFor("q1").followUps?.[0].answer).toBe("Google");
    expect(result.current.isChanged("q1")).toBe(false);
  });

  it("saves after a pause but never scores on its own", async () => {
    const saveAnswer = vi.fn(() => ok({ saved: true }));
    const score = vi.fn(() => ok({ applied: true, revision: 5, answers: [] }));
    const { result } = renderHook(() => useMatrixAnswers({ initialAnswers: [], initialRevision: 4, saveAnswer, score }));

    act(() => result.current.updateAnswer("q1", { answer: "draft" }));
    expect(result.current.answerFor("q1").answer).toBe("draft");
    await tick(600);
    expect(saveAnswer).toHaveBeenCalledWith("q1", { answer: "draft" }, {});
    await tick(10_000);
    expect(score).not.toHaveBeenCalled();
    expect(result.current.isChanged("q1")).toBe(true);
  });

  it("sends a pending save at once on flushSaves", async () => {
    const saveAnswer = vi.fn(() => ok({ saved: true }));
    const { result } = renderHook(() =>
      useMatrixAnswers({ initialAnswers: [], initialRevision: 0, saveAnswer, score: vi.fn(() => ok({ applied: false, revision: 0, answers: [] })) }),
    );
    act(() => result.current.updateAnswer("q1", { notRelevant: true }));
    await act(async () => {
      await result.current.flushSaves();
    });
    expect(saveAnswer).toHaveBeenCalledWith("q1", { notRelevant: true }, {});
  });

  it("sends a pending save when the component unmounts (leaving the page inside the app)", async () => {
    const saveAnswer = vi.fn(() => ok({ saved: true }));
    const { result, unmount } = renderHook(() =>
      useMatrixAnswers({ initialAnswers: [], initialRevision: 0, saveAnswer, score: vi.fn(() => ok({ applied: false, revision: 0, answers: [] })) }),
    );
    act(() => result.current.updateAnswer("q1", { answer: "half-typed" }));
    expect(saveAnswer).not.toHaveBeenCalled();
    unmount();
    await tick(0);
    expect(saveAnswer).toHaveBeenCalledWith("q1", { answer: "half-typed" }, {});
  });

  it.each([
    ["pagehide", () => window.dispatchEvent(new Event("pagehide"))],
    [
      "visibilitychange to hidden",
      () => {
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        document.dispatchEvent(new Event("visibilitychange"));
      },
    ],
  ])("sends a pending save at once, as a keepalive request, on %s", async (_name, hide) => {
    const saveAnswer = vi.fn(() => ok({ saved: true }));
    const { result } = renderHook(() =>
      useMatrixAnswers({ initialAnswers: [], initialRevision: 0, saveAnswer, score: vi.fn(() => ok({ applied: false, revision: 0, answers: [] })) }),
    );
    act(() => result.current.updateAnswer("q1", { answer: "half-typed" }));
    act(() => hide());
    await tick(0);
    expect(saveAnswer).toHaveBeenCalledTimes(1);
    expect(saveAnswer).toHaveBeenCalledWith("q1", { answer: "half-typed" }, { keepalive: true });
    await tick(600);
    expect(saveAnswer).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it("asks before the page unloads while a save is pending or in flight, and not otherwise", async () => {
    let release!: (r: { ok: true; data: unknown }) => void;
    const saveAnswer = vi.fn(() => new Promise<{ ok: true; data: unknown }>((r) => (release = r)));
    const { result } = renderHook(() =>
      useMatrixAnswers({ initialAnswers: [], initialRevision: 0, saveAnswer, score: vi.fn(() => ok({ applied: false, revision: 0, answers: [] })) }),
    );
    const unload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(unload()).toBe(false);
    act(() => result.current.updateAnswer("q1", { answer: "x" }));
    expect(unload()).toBe(true);
    await tick(0);
    // The pending save was sent as a keepalive request so it survives if the user leaves anyway.
    expect(saveAnswer).toHaveBeenCalledWith("q1", { answer: "x" }, { keepalive: true });
    expect(unload()).toBe(true);
    await act(async () => {
      release({ ok: true, data: {} });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(unload()).toBe(false);
  });

  it("on check, sends the pending save first, then scores the next revision and takes only score and reason", async () => {
    const order: string[] = [];
    const saveAnswer = vi.fn(() => {
      order.push("save");
      return ok({ saved: true });
    });
    const score = vi.fn(() => {
      order.push("score");
      return ok({ applied: true, revision: 5, answers: [{ questionId: "q1", answer: "server", score: 2, reason: "Partly", notRelevant: false }] });
    });
    const { result } = renderHook(() => useMatrixAnswers({ initialAnswers: [], initialRevision: 4, saveAnswer, score }));

    act(() => result.current.updateAnswer("q1", { answer: "draft" }));
    await act(async () => {
      await result.current.check();
    });
    expect(order).toEqual(["save", "score"]);
    expect(score).toHaveBeenCalledWith(5);
    expect(result.current.answerFor("q1")).toEqual({ questionId: "q1", answer: "draft", score: 2, reason: "Partly", notRelevant: false });
    expect(result.current.isChanged("q1")).toBe(false);
    expect(result.current.pendingCount).toBe(0);
  });

  it("counts loaded answers as checked and edited ones as pending until checked", async () => {
    const initialAnswers = [{ questionId: "q1", answer: "saved", score: 2, reason: "Partly", notRelevant: false }];
    const { result } = renderHook(() =>
      useMatrixAnswers({ initialAnswers, initialRevision: 0, saveAnswer: vi.fn(() => ok({})), score: vi.fn(() => ok({ applied: true, revision: 1, answers: [] })) }),
    );
    expect(result.current.isChanged("q1")).toBe(false);
    act(() => result.current.updateAnswer("q1", { answer: "saved!" }));
    act(() => result.current.updateAnswer("q2", { answer: "new" }));
    expect(result.current.isChanged("q1")).toBe(true);
    expect(result.current.pendingCount).toBe(2);
    act(() => result.current.updateAnswer("q1", { answer: "saved" }));
    expect(result.current.isChanged("q1")).toBe(false);
    expect(result.current.pendingCount).toBe(1);
  });

  it("shows checking while the score is in flight, and keeps an edit made meanwhile pending", async () => {
    let release!: (r: { ok: true; data: { applied: boolean; revision: number; answers: [] } }) => void;
    const score = vi.fn(() => new Promise<{ ok: true; data: { applied: boolean; revision: number; answers: [] } }>((r) => (release = r)));
    const { result } = renderHook(() => useMatrixAnswers({ initialAnswers: [], initialRevision: 0, saveAnswer: vi.fn(() => ok({})), score }));
    act(() => result.current.updateAnswer("q1", { answer: "a" }));
    let done!: Promise<void>;
    await act(async () => {
      done = result.current.check();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.checking).toBe(true);
    act(() => result.current.updateAnswer("q1", { answer: "ab" }));
    await act(async () => {
      release({ ok: true, data: { applied: true, revision: 1, answers: [] } });
      await done;
    });
    expect(result.current.checking).toBe(false);
    expect(result.current.isChanged("q1")).toBe(true);
  });

  it("ignores a late reply for an older check once a newer check has been applied", async () => {
    const releases: ((r: unknown) => void)[] = [];
    const score = vi.fn(() => new Promise((r) => releases.push(r))) as unknown as (n: number) => Promise<never>;
    const { result } = renderHook(() => useMatrixAnswers({ initialAnswers: [], initialRevision: 0, saveAnswer: vi.fn(() => ok({})), score }));
    act(() => result.current.updateAnswer("q1", { answer: "a" }));
    let first!: Promise<void>;
    let second!: Promise<void>;
    await act(async () => {
      first = result.current.check();
      await vi.advanceTimersByTimeAsync(0);
      second = result.current.check();
      await vi.advanceTimersByTimeAsync(0);
    });
    const reply = (score: number, reason: string, revision: number) => ({
      ok: true,
      data: { applied: true, revision, answers: [{ questionId: "q1", answer: "a", score, reason, notRelevant: false }] },
    });
    await act(async () => {
      releases[1](reply(3, "newer", 2));
      await second;
      releases[0](reply(1, "older", 1));
      await first;
    });
    expect(result.current.answerFor("q1").reason).toBe("newer");
    expect(result.current.answerFor("q1").score).toBe(3);
  });

  it("reports a failed check with its code and message, and leaves the answer pending", async () => {
    const score = vi.fn(() => Promise.resolve({ ok: false as const, code: "LIMIT_REACHED", message: "Daily limit reached" }));
    const { result } = renderHook(() => useMatrixAnswers({ initialAnswers: [], initialRevision: 0, saveAnswer: vi.fn(() => ok({})), score }));
    act(() => result.current.updateAnswer("q1", { answer: "a" }));
    await act(async () => {
      await result.current.check();
    });
    expect(result.current.checkError).toEqual({ code: "LIMIT_REACHED", message: "Daily limit reached" });
    expect(result.current.checking).toBe(false);
    expect(result.current.isChanged("q1")).toBe(true);
  });

  it("marks every answer stale when the prompt changes, until the next check", async () => {
    const score = vi.fn(() => ok({ applied: true, revision: 1, answers: [] }));
    const { result } = renderHook(() => useMatrixAnswers({ initialAnswers: [], initialRevision: 0, saveAnswer: vi.fn(() => ok({})), score }));
    expect(result.current.contextStale).toBe(false);
    act(() => result.current.markStale());
    expect(result.current.contextStale).toBe(true);
    expect(score).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.check();
    });
    expect(result.current.contextStale).toBe(false);
  });

  it("never scores when the caller has no scorer, so there is no failure to report", async () => {
    const saveAnswer = vi.fn(() => ok({}));
    const { result } = renderHook(() => useMatrixAnswers({ initialAnswers: [], initialRevision: 0, saveAnswer, score: null }));
    expect(result.current.canCheck).toBe(false);
    act(() => result.current.updateAnswer("q1", { answer: "draft" }));
    await act(async () => {
      await result.current.check();
    });
    expect(result.current.checking).toBe(false);
    await tick(600);
    expect(saveAnswer).toHaveBeenCalledTimes(1);
    expect(result.current.checkError).toBeNull();
  });
});
