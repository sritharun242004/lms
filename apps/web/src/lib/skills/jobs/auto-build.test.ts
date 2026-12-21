import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  jobFind: vi.fn(),
  jobUpdateMany: vi.fn(),
  skillFindMany: vi.fn(),
  skillUpdate: vi.fn(),
  jobUpdate: vi.fn(),
  activeFiles: vi.fn(),
  loadJobView: vi.fn(),
  planSkills: vi.fn(),
  runPluginGeneration: vi.fn(),
  consumeAiUsage: vi.fn(),
  refundAiUsage: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: { skillJob: { findFirst: m.jobFind, updateMany: m.jobUpdateMany, update: m.jobUpdate }, skillJobSkill: { findMany: m.skillFindMany, update: m.skillUpdate } },
}));
vi.mock("@/lib/ai/usage", () => ({ consumeAiUsage: m.consumeAiUsage, refundAiUsage: m.refundAiUsage }));
vi.mock("./jobs", () => ({ activeFiles: m.activeFiles, loadJobView: m.loadJobView, notGeneratingPlugin: () => [] }));
vi.mock("./skills", () => ({ planSkills: m.planSkills }));
vi.mock("./plugin-generate", async () => ({
  PLUGIN_GENERATION_FAILED_MESSAGE: "The AI couldn't finish writing this skill. Try again.",
  pluginStructureErrors: (skills: { role: string }[]) =>
    skills.filter((s) => s.role === "MAIN").length === 1 && skills.filter((s) => s.role === "SUB").length >= 2 ? [] : ["needs 1 main and 2+ sub-skills"],
  runPluginGeneration: m.runPluginGeneration,
}));

import { TooManySkillsError } from "./errors";
import { runAutoBuild, startAutoBuild, TOO_MANY_SKILLS_MESSAGE } from "./auto-build";

const CLAIM = new Date(Date.now() - 60_000);
const PLANNED = new Date(Date.now() - 3_600_000);
const valid = [{ role: "MAIN" }, { role: "SUB" }, { role: "SUB" }];
const draft = (skills: { role: string }[], suggestedAt: Date | null = PLANNED) => ({
  description: "Weekly digest",
  suggestedAt,
  pluginStatus: "DRAFT",
  pluginGenerationStartedAt: null,
  pluginValidationErrors: [],
  skills,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.jobUpdateMany.mockResolvedValue({ count: 1 });
  m.activeFiles.mockResolvedValue([]);
  m.refundAiUsage.mockResolvedValue(undefined);
  m.jobFind.mockImplementation(({ select }: { select: Record<string, unknown> }) =>
    Promise.resolve(select.suggestedAt ? { suggestedAt: PLANNED, skills: [] } : { pluginGenerationStartedAt: CLAIM }),
  );
});

describe("startAutoBuild", () => {
  it("claims the plugin and meters both units when the skills need planning", async () => {
    m.jobFind.mockResolvedValue(draft([]));
    m.loadJobView.mockResolvedValue({ plugin: { status: "GENERATING" } });
    await expect(startAutoBuild("j1", "u1", CLAIM)).resolves.toEqual({ plugin: { status: "GENERATING" }, plan: true });
    expect(m.jobUpdateMany.mock.calls[0][0].data).toMatchObject({ pluginStatus: "GENERATING", pluginGenerationStartedAt: CLAIM });
    expect(m.consumeAiUsage.mock.calls).toEqual([
      ["u1", "skill_split", CLAIM],
      ["u1", "plugin_generate", CLAIM],
    ]);
  });

  it("meters only the writing unit when the skills are already set, unless asked to re-plan", async () => {
    m.jobFind.mockResolvedValue(draft(valid));
    m.loadJobView.mockResolvedValue({ plugin: { status: "GENERATING" } });
    await expect(startAutoBuild("j1", "u1", CLAIM)).resolves.toMatchObject({ plan: false });
    expect(m.consumeAiUsage.mock.calls).toEqual([["u1", "plugin_generate", CLAIM]]);
    await expect(startAutoBuild("j1", "u1", CLAIM, { replan: true })).resolves.toMatchObject({ plan: true });
  });

  it("plans again when the skills weren't planned from the current brief (the prompt changed), even without replan", async () => {
    m.jobFind.mockResolvedValue(draft(valid, null));
    m.loadJobView.mockResolvedValue({ plugin: { status: "GENERATING" } });
    await expect(startAutoBuild("j1", "u1", CLAIM)).resolves.toMatchObject({ plan: true });
  });

  it("reports a daily limit on the click, hands back the planning unit and releases the claim", async () => {
    m.jobFind.mockResolvedValue(draft([]));
    m.consumeAiUsage.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Object.assign(new Error("limit"), { name: "LimitReachedError" }));
    await expect(startAutoBuild("j1", "u1", CLAIM)).rejects.toMatchObject({ name: "LimitReachedError" });
    expect(m.refundAiUsage).toHaveBeenCalledWith("u1", "skill_split", CLAIM);
    expect(m.jobUpdateMany.mock.calls.at(-1)![0].data).toMatchObject({ pluginStatus: "DRAFT" });
  });

  it("refuses a second click while a build is running", async () => {
    m.jobFind.mockResolvedValue({ ...draft([]), pluginStatus: "GENERATING", pluginGenerationStartedAt: new Date() });
    await expect(startAutoBuild("j1", "u1")).rejects.toMatchObject({ name: "PluginGeneratingError" });
  });
});

describe("runAutoBuild", () => {
  it("plans the skills when asked, then writes everything with a fresh stale clock", async () => {
    m.skillFindMany.mockResolvedValue(valid);
    await runAutoBuild("j1", "u1", { pollMs: 1, plan: true });
    expect(m.planSkills).toHaveBeenCalledWith("j1", "u1", expect.any(Date), { forBuild: true, claim: CLAIM });
    const restart = m.jobUpdateMany.mock.calls[0][0];
    expect(restart.where).toMatchObject({ pluginStatus: "GENERATING", pluginGenerationStartedAt: CLAIM });
    expect(restart.data.pluginGenerationStartedAt.getTime()).toBeGreaterThan(CLAIM.getTime());
    expect(m.runPluginGeneration).toHaveBeenCalledWith("j1", "u1");
  });

  it("keeps skills a person already set up, and gives the main skill files uploaded since they were planned", async () => {
    m.jobFind.mockImplementation(({ select }: { select: Record<string, unknown> }) =>
      Promise.resolve(
        select.suggestedAt
          ? { suggestedAt: PLANNED, skills: [{ id: "s-main", role: "MAIN", fileIds: ["old"] }, { id: "s-sub", role: "SUB", fileIds: [] }] }
          : { pluginGenerationStartedAt: CLAIM },
      ),
    );
    m.activeFiles.mockResolvedValue([
      { id: "old", createdAt: new Date(PLANNED.getTime() - 1000), analysisStatus: "READY" },
      { id: "dropped", createdAt: new Date(PLANNED.getTime() - 1000), analysisStatus: "READY" },
      { id: "template", createdAt: new Date(), analysisStatus: "READY" },
    ]);
    m.skillFindMany.mockResolvedValue(valid);
    await runAutoBuild("j1", "u1", { pollMs: 1 });
    expect(m.planSkills).not.toHaveBeenCalled();
    expect(m.skillUpdate).toHaveBeenCalledWith({ where: { id: "s-main" }, data: { fileIds: ["old", "template"] } });
    // The mark moves on, so a file taken off every skill later isn't added back on the next rebuild.
    expect(m.jobUpdate).toHaveBeenCalledWith({ where: { id: "j1" }, data: { suggestedAt: expect.any(Date) } });
    expect(m.runPluginGeneration).toHaveBeenCalled();
  });

  it("waits for uploaded files to finish analysing first", async () => {
    m.activeFiles
      .mockResolvedValueOnce([{ analysisStatus: "PENDING", analysisStartedAt: new Date() }])
      .mockResolvedValue([{ id: "f", createdAt: new Date(0), analysisStatus: "READY", analysisStartedAt: new Date() }]);
    m.skillFindMany.mockResolvedValue(valid);
    await runAutoBuild("j1", "u1", { pollMs: 1 });
    expect(m.runPluginGeneration).toHaveBeenCalled();
  });

  it("marks the build failed with the reason when the skills don't make a valid set, and hands back the writing unit", async () => {
    m.skillFindMany.mockResolvedValue([{ role: "MAIN" }]);
    await runAutoBuild("j1", "u1", { pollMs: 1, plan: true });
    expect(m.runPluginGeneration).not.toHaveBeenCalled();
    expect(m.refundAiUsage).toHaveBeenCalledWith("u1", "plugin_generate", CLAIM);
    expect(m.jobUpdateMany).toHaveBeenCalledWith({
      where: { id: "j1", pluginStatus: "GENERATING", pluginGenerationStartedAt: CLAIM },
      data: { pluginStatus: "FAILED", pluginValidationErrors: ["needs 1 main and 2+ sub-skills"] },
    });
  });

  it("says what to do when the task already has too many skills, and hands back both units", async () => {
    m.planSkills.mockRejectedValue(new TooManySkillsError());
    await runAutoBuild("j1", "u1", { pollMs: 1, plan: true });
    expect(m.refundAiUsage.mock.calls.map((c) => c[1]).sort()).toEqual(["plugin_generate", "skill_split"]);
    expect(m.jobUpdateMany.mock.calls.at(-1)![0].data).toEqual({ pluginStatus: "FAILED", pluginValidationErrors: [TOO_MANY_SKILLS_MESSAGE] });
  });

  it("leaves the plugin to a newer build that took the claim, handing back the writing unit", async () => {
    const { PluginGeneratingError } = await import("./errors");
    m.planSkills.mockRejectedValue(new PluginGeneratingError());
    await runAutoBuild("j1", "u1", { pollMs: 1, plan: true });
    expect(m.refundAiUsage.mock.calls.map((c) => c[1])).toEqual(["plugin_generate"]);
    expect(m.jobUpdateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ pluginStatus: "FAILED" }) }));
  });

  it("marks the build failed when planning throws, and never throws itself", async () => {
    m.planSkills.mockRejectedValue(new Error("ai down"));
    await expect(runAutoBuild("j1", "u1", { pollMs: 1, plan: true })).resolves.toBeUndefined();
    expect(m.refundAiUsage).toHaveBeenCalledWith("u1", "plugin_generate", CLAIM);
    expect(m.jobUpdateMany.mock.calls.at(-1)![0].data).toMatchObject({ pluginStatus: "FAILED" });
  });
});
