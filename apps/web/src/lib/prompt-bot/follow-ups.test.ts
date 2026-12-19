import { describe, expect, it } from "vitest";
import {
  followUpAnswersKey,
  mergeFollowUps,
  openFollowUpCount,
  parseFollowUps,
  sanitizeGeneratedFollowUps,
  withFollowUps,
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

  it("keeps answered follow-ups and replaces open ones with the new questions", () => {
    const merged = mergeFollowUps([answered, open], [{ question: "How many invites a day?", options: [] }], 1, newId);
    expect(merged.map((f) => f.question)).toEqual(["Which calendar do you use?", "How many invites a day?"]);
    expect(merged[0]).toBe(answered);
    expect(merged[1].answer).toBe("");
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
