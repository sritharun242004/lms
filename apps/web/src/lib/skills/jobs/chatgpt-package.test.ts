import { createHash, randomBytes } from "node:crypto";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { splitFrontmatter } from "../frontmatter";
import { pluginVersionRecord } from "./plugin";
import { buildChatGptPackage, pluginZipSize, toPluginVersionDetail } from "./plugin-download";
import { buildFixturePlugin, FIXTURE_PLUGIN, FIXTURE_SKILLS, fixtureFiles } from "./plugin-fixture.test-helper";

const DECK = new Uint8Array(randomBytes(256 * 1024));
const LOGO = new Uint8Array(randomBytes(512));
const BYTES = new Map([
  ["deck", DECK],
  ["logo", LOGO],
]);
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const SETUP = {
  name: "Quarterly Board Deck",
  description: "Builds the quarterly board deck in the house style.",
  instructions: "You build the quarterly board deck.\n\n## Skills\n- quarterly-deck runs the whole job.",
  builderBrief: "Build an agent that builds our quarterly board deck.",
  starters: ["Build this quarter's deck", "Check my draft deck"],
};

function detail(agentSetup: unknown) {
  const built = buildFixturePlugin(fixtureFiles(DECK, LOGO));
  const record = pluginVersionRecord(built.skills, built.files);
  const d = toPluginVersionDetail({ version: 3, name: FIXTURE_PLUGIN.name, displayName: FIXTURE_PLUGIN.displayName, createdAt: new Date("2026-12-21T09:00:00Z"), ...record, agentSetup });
  if (!d) throw new Error("fixture did not round-trip");
  return d;
}

describe("ChatGPT package", () => {
  const d = detail(SETUP);
  const entries = unzipSync(buildChatGptPackage(d, BYTES));
  const root = `${FIXTURE_PLUGIN.name}-chatgpt/`;
  const text = (path: string) => strFromU8(entries[`${root}${path}`]);

  it("holds the setup guide, the three things to copy, one zip per skill and the originals", () => {
    const top = new Set(Object.keys(entries).map((p) => p.slice(root.length).split("/")[0]));
    expect(top).toEqual(new Set(["README.txt", "1-paste-into-agent-builder.txt", "2-instructions.txt", "3-name-description-starters.txt", "skills", "files"]));
    expect(text("1-paste-into-agent-builder.txt").trim()).toBe(SETUP.builderBrief);
    expect(text("2-instructions.txt").trim()).toBe(SETUP.instructions);
    expect(text("3-name-description-starters.txt")).toContain("Name\nQuarterly Board Deck");
    expect(text("3-name-description-starters.txt")).toContain("Conversation starters\nBuild this quarter's deck\nCheck my draft deck");
    const readme = text("README.txt");
    expect(readme).toMatch(/ChatGPT Business, Enterprise or Edu/);
    expect(readme).toMatch(/Add skill, then Upload/);
  });

  it("makes each skill its own upload zip: one top folder holding SKILL.md with name and description", () => {
    for (const skill of FIXTURE_SKILLS) {
      const inner = unzipSync(entries[`${root}skills/${skill.name}.zip`]);
      const paths = Object.keys(inner);
      expect(new Set(paths.map((p) => p.split("/")[0]))).toEqual(new Set([skill.name]));
      const md = strFromU8(inner[`${skill.name}/SKILL.md`]);
      const fm = parse(splitFrontmatter(md)!.frontmatter) as Record<string, unknown>;
      expect(fm.name).toBe(skill.name);
      expect(typeof fm.description).toBe("string");
    }
  });

  it("puts every original in files/ once, byte for byte", () => {
    const files = Object.keys(entries).filter((p) => p.startsWith(`${root}files/`));
    expect(files).toHaveLength(2);
    expect(new Set(files.map((p) => sha(entries[p])))).toEqual(new Set([sha(DECK), sha(LOGO)]));
  });

  it("never sends people to Claude", () => {
    for (const p of ["README.txt", "1-paste-into-agent-builder.txt", "2-instructions.txt", "3-name-description-starters.txt"]) {
      expect(text(p)).not.toMatch(/Claude|\.claude-plugin|slash command/i);
    }
    expect(Object.keys(entries).some((p) => p.includes(".claude-plugin") || p.includes("/commands/"))).toBe(false);
  });

  it("still packages versions made before agent setups existed, with a plain setup", () => {
    const old = unzipSync(buildChatGptPackage(detail(null), BYTES));
    expect(strFromU8(old[`${root}2-instructions.txt`])).toContain("## Skills");
    expect(strFromU8(old[`${root}1-paste-into-agent-builder.txt`])).toMatch(/^Build an agent that does this task:/);
  });

  it("estimates its size before any bytes load", () => {
    expect(pluginZipSize(d, "chatgpt")).toBeGreaterThan(DECK.length * 2);
  });
});
