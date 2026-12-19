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

  it("keeps answered and open follow-ups with their ids, and adds new questions only where there is room", () => {
    const merged = mergeFollowUps([answered, open], [{ question: "How many invites a day?", options: [] }, { question: "Third?", options: [] }], 1, newId);
    expect(merged.map((f) => f.id)).toEqual(["a1", "o1", expect.stringMatching(/^f\d+$/)]);
    expect(merged[2]).toMatchObject({ question: "How many invites a day?", answer: "" });
  });

  it("never drops an answered follow-up, however many there are", () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ id: `a${i}`, question: `Q${i}?`, options: [], answer: `A${i}` }));
    const merged = mergeFollowUps(many, [{ question: "New?", options: [] }], 2, newId);
    expect(merged.map((f) => f.id)).toEqual(many.map((f) => f.id));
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
