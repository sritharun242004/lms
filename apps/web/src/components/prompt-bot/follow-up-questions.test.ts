/** @vitest-environment jsdom */
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FollowUpQuestions } from "./follow-up-questions";
import type { MatrixAnswers } from "./use-matrix-answers";

afterEach(cleanup);

function stateWith(followUps: { id: string; question: string; options: string[]; answer: string }[]) {
  const updateFollowUp = vi.fn();
  const state = {
    answerFor: () => ({ questionId: "q1", answer: "", score: 1, reason: null, notRelevant: false, followUps }),
    updateFollowUp,
  } as unknown as MatrixAnswers;
  return { state, updateFollowUp };
}

describe("FollowUpQuestions", () => {
  it("shows nothing when the topic has no follow-ups", () => {
    const { state } = stateWith([]);
    const { container } = render(createElement(FollowUpQuestions, { state, questionId: "q1" }));
    expect(container.textContent).toBe("");
  });

  it("asks each question with likely answers to pick and a box to type one", () => {
    const { state, updateFollowUp } = stateWith([
      { id: "f1", question: "Which calendar do you use?", options: ["Google", "Outlook"], answer: "Google" },
      { id: "f2", question: "How many invites a day?", options: [], answer: "" },
    ]);
    render(createElement(FollowUpQuestions, { state, questionId: "q1" }));
    expect(screen.getByRole("heading", { name: "Quick questions" })).toBeTruthy();
    expect(screen.getByText("1 to answer. They count toward this topic.")).toBeTruthy();

    const google = screen.getByRole("button", { name: "Google" });
    expect(google.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Outlook" }));
    expect(updateFollowUp).toHaveBeenCalledWith("q1", "f1", "Outlook");
    fireEvent.click(google);
    expect(updateFollowUp).toHaveBeenCalledWith("q1", "f1", "");

    fireEvent.change(screen.getByLabelText("How many invites a day?"), { target: { value: "About 20" } });
    expect(updateFollowUp).toHaveBeenCalledWith("q1", "f2", "About 20");
  });

  it("keeps typed text in the box even when it matches an option", () => {
    const followUps = [{ id: "f1", question: "Which calendar do you use?", options: ["Google"], answer: "" }];
    const { state } = stateWith(followUps);
    const { rerender } = render(createElement(FollowUpQuestions, { state, questionId: "q1" }));
    fireEvent.change(screen.getByLabelText("Which calendar do you use?"), { target: { value: "Google" } });
    followUps[0].answer = "Google";
    rerender(createElement(FollowUpQuestions, { state, questionId: "q1" }));
    expect((screen.getByLabelText("Which calendar do you use?") as HTMLInputElement).value).toBe("Google");
    expect(screen.getByRole("button", { name: "Google" }).getAttribute("aria-pressed")).toBe("false");
  });
});
