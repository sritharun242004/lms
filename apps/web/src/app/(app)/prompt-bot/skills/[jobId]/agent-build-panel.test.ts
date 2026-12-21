/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobView } from "@/lib/skills/jobs/types";

const mocks = vi.hoisted(() => ({ buildAgent: vi.fn(), downloadZip: vi.fn(), toastError: vi.fn() }));
vi.mock("@/lib/skills/jobs/client", () => ({
  buildAgent: mocks.buildAgent,
  pluginDownloadUrl: (id: string, v: number, f: string) => `/dl/${id}/${v}/${f}`,
}));
vi.mock("@/lib/skills/client", () => ({ downloadZip: mocks.downloadZip }));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError } }));
vi.mock("./question-files", () => ({ AgentFiles: () => createElement("div", { "data-testid": "files" }) }));

import { AgentBuildPanel } from "./agent-build-panel";
import { jobView, MAIN, pluginView, SUBS } from "./plugin-fixtures";

const SETUP = {
  name: "Weekly Feedback Digest",
  description: "Turns workshop feedback into a one-page email.",
  instructions: "You turn feedback into a digest.",
  builderBrief: "Build an agent that writes our weekly feedback digest.",
  starters: ["Run this week's digest", "Summarise these responses"],
};

const mount = (job: JobView, canBuild = true) => {
  const props = {
    job,
    aiConfigured: true,
    canBuild,
    onPluginChange: vi.fn(),
    onFileChange: vi.fn(),
    onFileRemoved: vi.fn(),
    flushSaves: vi.fn(async () => {}),
  };
  render(createElement(AgentBuildPanel, props));
  return props;
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.downloadZip.mockResolvedValue({ ok: true });
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => {}) } });
});
afterEach(cleanup);

describe("AgentBuildPanel", () => {
  it("offers one button to build, with an optional files box, and saves first", async () => {
    mocks.buildAgent.mockResolvedValue({ ok: true, data: pluginView({ status: "GENERATING" }) });
    const props = mount(jobView());
    expect(screen.getByTestId("files")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Build my ChatGPT agent" }));
    });
    expect(props.flushSaves).toHaveBeenCalled();
    expect(mocks.buildAgent).toHaveBeenCalledWith(jobView().id);
    expect(props.onPluginChange).toHaveBeenCalledWith(expect.objectContaining({ status: "GENERATING" }));
  });

  it("keeps the button off until the task is described", () => {
    mount(jobView(), false);
    expect((screen.getByRole("button", { name: "Build my ChatGPT agent" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows where the build is while it runs", () => {
    mount(jobView({ skills: [MAIN, ...SUBS], plugin: pluginView({ status: "GENERATING" }) }));
    expect(screen.getByRole("heading", { name: "Building your agent" })).toBeTruthy();
    expect(screen.getByText(/Planning the skills/).textContent).toContain("(done)");
    expect(screen.getByText(/Writing the skills/).textContent).toContain("(in progress)");
  });

  it("when ready, offers the ChatGPT download, copy buttons for the setup, and Claude as an extra", async () => {
    mount(jobView({ skills: [MAIN, ...SUBS], plugin: pluginView({ status: "READY", latestVersion: 2, agentSetup: SETUP }) }));
    expect(screen.getByRole("heading", { name: "Weekly Feedback Digest" })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy builder brief" }));
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(SETUP.builderBrief);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Download for ChatGPT/ }));
    });
    expect(mocks.downloadZip).toHaveBeenCalledWith(`/dl/${jobView().id}/2/chatgpt`);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Also download for Claude" }));
    });
    expect(mocks.downloadZip).toHaveBeenCalledWith(`/dl/${jobView().id}/2/plugin`);
  });

  it("says why a build failed and offers to try again", () => {
    mount(jobView({ plugin: pluginView({ status: "FAILED", validationErrors: ["The AI couldn't finish writing this skill. Try again."] }) }));
    expect(screen.getByRole("alert").textContent).toContain("The build didn't finish");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Build my ChatGPT agent" })).toBeNull();
  });
});
