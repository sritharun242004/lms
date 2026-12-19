import { describe, expect, it } from "vitest";
import {
  followUpAnswersKey,
  mergeFollowUps,
  openFollowUpCount,
  parseFollowUps,
  sanitizeGeneratedFollowUps,
  withFollowUps,
  withSavedAnswer,
  type FollowUp,
} from "./follow-ups";

let n = 0;
const newId = () => `f${++n}`;
const answered: FollowUp = { id: "a1", question: "Which calendar do you use?", options: ["Google", "Outlook"], answer: "Google" };
const open: FollowUp = { id: "o1", question: "Do you have admin access?", options: ["Yes", "No"], answer: "" };

describe("follow-ups", () => {
  it("reads stored JSON defensively, dropping malformed rows and capping options", () => {
    const parsed = parseFollowUps([
      answered,
      { id: "", question: "no id" },
      "junk",
      { id: "x", question: "  Budget?  ", options: ["a", "A", "b", "c", "d", "e", 3], answer: 5 },
    ]);
    expect(parsed).toEqual([answered, { id: "x", question: "Budget?", options: ["a", "b", "c", "d"], answer: "" }]);
    expect(parseFollowUps(null)).toEqual([]);
  });

  it("keeps at most two generated follow-ups, without duplicates or blanks", () => {
    const out = sanitizeGeneratedFollowUps([
      { question: "Which tools?", options: ["Zapier"] },
      { question: "which tools?" },
      { question: "  " },
      { question: "Team size?", options: [] },
      { question: "Third?" },
    ]);
    expect(out).toEqual([
      { question: "Which tools?", options: ["Zapier"] },
      { question: "Team size?", options: [] },
    ]);
  });

  it("keeps answered follow-ups in order and replaces open ones with the scorer's new questions", () => {
    const merged = mergeFollowUps([open, answered], [{ question: "How many invites a day?", options: [] }], 1, newId);
    expect(merged.map((f) => f.question)).toEqual(["Which calendar do you use?", "How many invites a day?"]);
    expect(merged[0]).toBe(answered);
  });

  it("never drops an answered follow-up, however many there are", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ id: `a${i}`, question: `Q${i}?`, options: [], answer: `A${i}` }));
    const merged = mergeFollowUps(many, [{ question: "New?", options: [] }, { question: "Other?", options: [] }], 2, newId);
    expect(merged.slice(0, 7).map((f) => f.id)).toEqual(many.map((f) => f.id));
    expect(merged).toHaveLength(8);
  });

  it("keeps the id of an open question the scorer asks again", () => {
    const merged = mergeFollowUps([open], [{ question: "do you have ADMIN access?", options: [] }], 1, newId);
    expect(merged.map((f) => f.id)).toEqual(["o1"]);
  });

  it("puts an answer to a replaced question onto the same question, never a duplicate", () => {
    const reasked = { ...open, id: "o9" };
    expect(withSavedAnswer([reasked], { id: "o1", answer: "Yes", question: open.question })).toEqual([{ ...reasked, answer: "Yes" }]);
  });

  it("treats clearing a replaced question's answer as nothing to save", () => {
    expect(withSavedAnswer([answered], { id: "gone", answer: "", question: "Q?" })).toEqual([answered]);
  });

  it("makes room by dropping an open question, and refuses only when every place holds an answer", () => {
    const answeredMany = Array.from({ length: 7 }, (_, i) => ({ id: `a${i}`, question: `Q${i}?`, options: [], answer: `A${i}` }));
    const withOpen = withSavedAnswer([...answeredMany, open], { id: "n1", answer: "Yes", question: "New?" });
    expect(withOpen?.map((f) => f.id)).toEqual([...answeredMany.map((f) => f.id), "n1"]);
    const full = [...answeredMany, { ...answered, id: "a7", question: "Q7?" }];
    expect(withSavedAnswer(full, { id: "n1", answer: "Yes", question: "New?" })).toBeNull();
  });

  it("saves an answer in place, or adds back an answered question a check replaced meanwhile", () => {
    expect(withSavedAnswer([open], { id: "o1", answer: " Yes " })).toEqual([{ ...open, answer: "Yes" }]);
    expect(withSavedAnswer([answered], { id: "gone", answer: "Yes", question: "Do you have admin access?", options: ["Yes", "No"] })).toEqual([
      answered,
      { id: "gone", question: "Do you have admin access?", options: ["Yes", "No"], answer: "Yes" },
    ]);
    expect(withSavedAnswer([answered], { id: "gone", answer: "Yes" })).toBeNull();
  });

  it("never re-asks a question that was already answered", () => {
    const merged = mergeFollowUps([answered], [{ question: "which calendar do you use?", options: [] }], 2, newId);
    expect(merged).toEqual([answered]);
  });

  it("drops open follow-ups once the topic is fully answered", () => {
    expect(mergeFollowUps([answered, open], [{ question: "More?", options: [] }], 3, newId)).toEqual([answered]);
  });

  it("appends answered follow-ups to the topic's answer for the scorer and enhancer", () => {
    expect(withFollowUps("Too many invites.", [answered, open])).toBe("Too many invites.\nWhich calendar do you use? Google");
    expect(withFollowUps("", [answered])).toBe("Which calendar do you use? Google");
    expect(withFollowUps("Only this", undefined)).toBe("Only this");
  });

  it("counts open questions and keys answered ones", () => {
    expect(openFollowUpCount([answered, open])).toBe(1);
    expect(followUpAnswersKey([answered, open])).toBe("a1=Google");
    expect(followUpAnswersKey(undefined)).toBe("");
  });
});
