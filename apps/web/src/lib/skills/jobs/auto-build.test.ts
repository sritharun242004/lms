import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  jobFind: vi.fn(),
  jobUpdateMany: vi.fn(),
  skillFindMany: vi.fn(),
  activeFiles: vi.fn(),
  loadJobView: vi.fn(),
  planSkills: vi.fn(),
  runPluginGeneration: vi.fn(),
  consumeAiUsage: vi.fn(),
}));
vi.mock("@/lib/db/prisma", () => ({
  prisma: { skillJob: { findFirst: m.jobFind, updateMany: m.jobUpdateMany }, skillJobSkill: { findMany: m.skillFindMany } },
}));
vi.mock("@/lib/ai/usage", () => ({ consumeAiUsage: m.consumeAiUsage }));
vi.mock("./jobs", () => ({ activeFiles: m.activeFiles, loadJobView: m.loadJobView, notGeneratingPlugin: () => [] }));
vi.mock("./skills", () => ({ planSkills: m.planSkills }));
vi.mock("./plugin-generate", async () => ({
  PLUGIN_GENERATION_FAILED_MESSAGE: "The AI couldn't finish writing this skill. Try again.",
  pluginStructureErrors: (skills: { role: string }[]) =>
    skills.filter((s) => s.role === "MAIN").length === 1 && skills.filter((s) => s.role === "SUB").length >= 2 ? [] : ["needs 1 main and 2+ sub-skills"],
  runPluginGeneration: m.runPluginGeneration,
}));

import { runAutoBuild, startAutoBuild } from "./auto-build";

const CLAIM = new Date(Date.now() - 60_000);
const valid = [{ role: "MAIN" }, { role: "SUB" }, { role: "SUB" }];

beforeEach(() => {
  vi.clearAllMocks();
  m.jobUpdateMany.mockResolvedValue({ count: 1 });
  m.activeFiles.mockResolvedValue([]);
  m.jobFind.mockResolvedValue({ pluginGenerationStartedAt: CLAIM });
});

describe("startAutoBuild", () => {
  it("claims the plugin, meters one plugin_generate unit and reports it as generating", async () => {
    m.jobFind.mockResolvedValue({ description: "Weekly digest", pluginStatus: "DRAFT", pluginGenerationStartedAt: null, pluginValidationErrors: [] });
    m.loadJobView.mockResolvedValue({ plugin: { status: "GENERATING" } });
    await expect(startAutoBuild("j1", "u1", CLAIM)).resolves.toEqual({ status: "GENERATING" });
    expect(m.jobUpdateMany.mock.calls[0][0].data).toMatchObject({ pluginStatus: "GENERATING", pluginGenerationStartedAt: CLAIM });
    expect(m.consumeAiUsage).toHaveBeenCalledWith("u1", "plugin_generate", CLAIM);
  });

  it("refuses a second click while a build is running", async () => {
    m.jobFind.mockResolvedValue({ description: "x", pluginStatus: "GENERATING", pluginGenerationStartedAt: new Date(), pluginValidationErrors: [] });
    await expect(startAutoBuild("j1", "u1")).rejects.toMatchObject({ name: "PluginGeneratingError" });
  });
});

describe("runAutoBuild", () => {
  it("plans the skills when there are none, then writes everything with a fresh stale clock", async () => {
    m.skillFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce(valid);
    await runAutoBuild("j1", "u1", { pollMs: 1 });
    expect(m.planSkills).toHaveBeenCalledWith("j1", "u1", expect.any(Date), { forBuild: true });
    const restart = m.jobUpdateMany.mock.calls[0][0];
    expect(restart.where).toMatchObject({ pluginStatus: "GENERATING", pluginGenerationStartedAt: CLAIM });
    expect(restart.data.pluginGenerationStartedAt.getTime()).toBeGreaterThan(CLAIM.getTime());
    expect(m.runPluginGeneration).toHaveBeenCalledWith("j1", "u1");
  });

  it("keeps skills a person already set up instead of re-planning them", async () => {
    m.skillFindMany.mockResolvedValue(valid);
    await runAutoBuild("j1", "u1", { pollMs: 1 });
    expect(m.planSkills).not.toHaveBeenCalled();
    expect(m.runPluginGeneration).toHaveBeenCalled();
  });

  it("waits for uploaded files to finish analysing first", async () => {
    m.activeFiles
      .mockResolvedValueOnce([{ analysisStatus: "PENDING", analysisStartedAt: new Date() }])
      .mockResolvedValueOnce([{ analysisStatus: "READY", analysisStartedAt: new Date() }]);
    m.skillFindMany.mockResolvedValue(valid);
    await runAutoBuild("j1", "u1", { pollMs: 1 });
    expect(m.activeFiles).toHaveBeenCalledTimes(2);
    expect(m.runPluginGeneration).toHaveBeenCalled();
  });

  it("marks the build failed, with the reason, when planning gives too few skills", async () => {
    m.skillFindMany.mockResolvedValue([{ role: "MAIN" }]);
    await runAutoBuild("j1", "u1", { pollMs: 1 });
    expect(m.runPluginGeneration).not.toHaveBeenCalled();
    expect(m.jobUpdateMany).toHaveBeenCalledWith({
      where: { id: "j1", pluginStatus: "GENERATING", pluginGenerationStartedAt: CLAIM },
      data: { pluginStatus: "FAILED", pluginValidationErrors: ["needs 1 main and 2+ sub-skills"] },
    });
  });

  it("marks the build failed when planning throws, and never throws itself", async () => {
    m.skillFindMany.mockResolvedValue([]);
    m.planSkills.mockRejectedValue(new Error("limit"));
    await expect(runAutoBuild("j1", "u1", { pollMs: 1 })).resolves.toBeUndefined();
    expect(m.jobUpdateMany.mock.calls.at(-1)![0].data).toMatchObject({ pluginStatus: "FAILED" });
  });
});
