import { createHash, randomBytes } from "node:crypto";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { splitFrontmatter } from "../frontmatter";
import { pluginVersionRecord } from "./plugin";
import { buildSkillsPackage, pluginZipSize, toPluginVersionDetail } from "./plugin-download";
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

describe("skills package", () => {
  const d = detail(SETUP);
  const entries = unzipSync(buildSkillsPackage(d, BYTES));
  const root = `${FIXTURE_PLUGIN.name}-skills/`;
  const text = (path: string) => strFromU8(entries[`${root}${path}`]);

  it("holds the README, the texts to copy, one zip per skill and the originals", () => {
    const top = new Set(Object.keys(entries).map((p) => p.slice(root.length).split("/")[0]));
    expect(top).toEqual(new Set(["README.txt", "instructions.txt", "chatgpt-agent-builder-brief.txt", "name-description-starters.txt", "skills", "files"]));
    expect(text("chatgpt-agent-builder-brief.txt").trim()).toBe(SETUP.builderBrief);
    expect(text("instructions.txt").trim()).toBe(SETUP.instructions);
    expect(text("name-description-starters.txt")).toContain("Name\nQuarterly Board Deck");
    expect(text("name-description-starters.txt")).toContain("Conversation starters\nBuild this quarter's deck\nCheck my draft deck");
  });

  it("lets the person pick the tool: the README has steps for ChatGPT, Claude and any other tool", () => {
    const readme = text("README.txt");
    expect(readme).toMatch(/Use them in ChatGPT \(workspace agent\)[\s\S]*ChatGPT Business, Enterprise or Edu[\s\S]*Add skill, then Upload/);
    expect(readme).toMatch(/Use them in Claude[\s\S]*Upload skill/);
    expect(readme).toMatch(/Use them in another tool[\s\S]*Agent Skills/);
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

  it("keeps the texts to copy tool-neutral, and the Claude plugin files out", () => {
    for (const p of ["instructions.txt", "name-description-starters.txt"]) {
      expect(text(p)).not.toMatch(/Claude|ChatGPT|\.claude-plugin|slash command/i);
    }
    expect(Object.keys(entries).some((p) => p.includes(".claude-plugin") || p.includes("/commands/"))).toBe(false);
  });

  it("still packages versions made before agent setups existed, with a plain setup", () => {
    const old = unzipSync(buildSkillsPackage(detail(null), BYTES));
    expect(strFromU8(old[`${root}instructions.txt`])).toContain("## Skills");
    expect(strFromU8(old[`${root}chatgpt-agent-builder-brief.txt`])).toMatch(/^Build an agent that does this task:/);
  });

  it("estimates its size before any bytes load", () => {
    expect(pluginZipSize(d, "skills")).toBeGreaterThan(DECK.length * 2);
  });
});
