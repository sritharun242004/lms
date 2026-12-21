"use client";
import * as React from "react";
import { Blocks, Check, Copy, Download, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { downloadZip } from "@/lib/skills/client";
import { buildAgent, pluginDownloadUrl } from "@/lib/skills/jobs/client";
import type { JobFileView, JobView, PluginView } from "@/lib/skills/jobs/types";
import { cn } from "@/lib/utils";
import { AgentFiles } from "./question-files";

type Props = {
  job: JobView;
  aiConfigured: boolean;
  /** False until the task is described well enough to build from (the page says what is missing). */
  canBuild: boolean;
  onPluginChange(plugin: PluginView): void;
  onFileChange(file: JobFileView): void;
  onFileRemoved(fileId: string): void;
  /** Sends pending saves (the description, answers) before a build reads them. */
  flushSaves(): Promise<void>;
};

/**
 * "Build my skills": one button from a described task to a finished set of skills, with no questions or review
 * screens. Shows the build's progress, then one download and short steps for the tool the person picks.
 */
export function AgentBuildPanel({ job, aiConfigured, canBuild, onPluginChange, onFileChange, onFileRemoved, flushSaves }: Props) {
  const [starting, setStarting] = React.useState(false);
  const plugin = job.plugin;
  const building = plugin.status === "GENERATING";
  const built = plugin.latestVersion > 0;

  async function build() {
    setStarting(true);
    try {
      await flushSaves();
      const result = await buildAgent(job.id);
      if (!result.ok) return void toast.error(result.message);
      onPluginChange(result.data);
    } finally {
      setStarting(false);
    }
  }

  if (building) return <BuildProgress planned={job.skills.length > 0} />;

  return (
    <div className="flex flex-col gap-5">
      {plugin.status === "FAILED" && (
        <section role="alert" className="glass flex flex-wrap items-start justify-between gap-3 rounded-[1.75rem] border-destructive/30! p-5">
          <div className="flex min-w-0 flex-1 basis-72 gap-3">
            <TriangleAlert className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
            <div className="min-w-0">
              <h2 className="font-semibold">The build didn&apos;t finish</h2>
              <ul className="mt-1 list-disc pl-5 text-sm text-muted-foreground">
                {plugin.validationErrors.slice(0, 4).map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          </div>
          <Button onClick={() => void build()} disabled={starting || !aiConfigured}>
            <RefreshCw className="size-4" aria-hidden />
            Try again
          </Button>
        </section>
      )}

      {built ? (
        <AgentResult job={job} />
      ) : (
        <section aria-labelledby="build-agent-heading" className="glass rounded-[1.75rem] p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 flex-1 basis-72 gap-3">
              <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary dark:text-brand-400">
                <Blocks className="size-5" />
              </span>
              <div className="min-w-0">
                <h2 id="build-agent-heading" className="text-lg font-semibold">
                  Build your skills
                </h2>
                <p className="mt-0.5 text-sm text-pretty text-muted-foreground">
                  One click writes the skills and their instructions, ready for ChatGPT, Claude or any tool that takes skills. It takes a few minutes.
                </p>
              </div>
            </div>
            {plugin.status !== "FAILED" && (
              <Button size="lg" onClick={() => void build()} disabled={starting || !aiConfigured || !canBuild} aria-busy={starting || undefined}>
                {starting ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Blocks className="size-4" aria-hidden />}
                Build my skills
              </Button>
            )}
          </div>
          <div className="mt-5 border-t border-border/60 pt-4">
            <h3 className="text-sm font-medium">Templates or examples (optional)</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Add files the skills should follow, such as a template, a past example or brand guidelines. They&apos;re read before the build.
            </p>
            <div className="mt-3">
              <AgentFiles
                jobId={job.id}
                files={job.files.filter((f) => !f.questionId)}
                aiConfigured={aiConfigured}
                onFileChange={onFileChange}
                onFileRemoved={onFileRemoved}
              />
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

const STAGES = ["Planning the skills", "Writing the skills and their instructions", "Packaging the download"];

function BuildProgress({ planned }: { planned: boolean }) {
  const current = planned ? 1 : 0;
  return (
    <section aria-labelledby="build-progress-heading" className="glass rounded-[1.75rem] p-5 sm:p-6" aria-busy="true">
      <h2 id="build-progress-heading" className="flex items-center gap-2 text-lg font-semibold">
        <Loader2 className="size-5 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
        Building your skills
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">This takes a few minutes. You can leave this page; the build keeps going.</p>
      <ol className="mt-4 flex flex-col gap-2">
        {STAGES.map((label, i) => (
          <li key={label} className={cn("flex items-center gap-2.5 text-sm", i > current ? "text-muted-foreground" : "text-foreground")}>
            <span
              aria-hidden
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold tabular-nums",
                i < current ? "bg-success/15 text-success" : i === current ? "bg-primary text-primary-foreground" : "bg-black/5 dark:bg-white/10",
              )}
            >
              {i < current ? <Check className="size-3" strokeWidth={3} /> : i + 1}
            </span>
            {label}
            {i === current && <span className="sr-only"> (in progress)</span>}
            {i < current && <span className="sr-only"> (done)</span>}
          </li>
        ))}
      </ol>
    </section>
  );
}

function CopyButton({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = React.useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy. Select the text in the download instead.");
    }
  }
  return (
    <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
      {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      {copied ? "Copied" : label}
    </Button>
  );
}

type Tool = "chatgpt" | "claude" | "other";
const TOOLS: { id: Tool; label: string }[] = [
  { id: "chatgpt", label: "ChatGPT" },
  { id: "claude", label: "Claude" },
  { id: "other", label: "Other tools" },
];
const TOOL_KEY = "skills-builder:tool";

const readTool = (): Tool => {
  try {
    const saved = window.localStorage.getItem(TOOL_KEY);
    return saved === "claude" || saved === "other" ? saved : "chatgpt";
  } catch {
    return "chatgpt"; // Storage blocked: the default.
  }
};
const toolListeners = new Set<() => void>();
const subscribeTool = (listener: () => void) => {
  toolListeners.add(listener);
  return () => void toolListeners.delete(listener);
};

/** The tool last picked on this device, so the steps open where the person works. Never required. */
function useRememberedTool(): [Tool, (tool: Tool) => void] {
  const [picked, setPicked] = React.useState<Tool | null>(null);
  const saved = React.useSyncExternalStore(subscribeTool, readTool, () => "chatgpt" as Tool);
  const pick = (next: Tool) => {
    setPicked(next);
    try {
      window.localStorage.setItem(TOOL_KEY, next);
    } catch {
      // Storage blocked: the pick still holds for this visit.
    }
    toolListeners.forEach((l) => l());
  };
  return [picked ?? saved, pick];
}

function AgentResult({ job }: { job: JobView }) {
  const [downloading, setDownloading] = React.useState<"skills" | "plugin" | null>(null);
  const [tool, setTool] = useRememberedTool();
  const tabsId = React.useId();
  const setup = job.plugin.agentSetup;
  const version = job.plugin.latestVersion;
  // Counted from the version the download holds, not the live task (which Fine-tune may have changed since).
  const built = job.plugin.versions.find((v) => v.version === version);
  const skills = built?.skills ?? job.skills.length;
  const files = built?.originals ?? 0;

  async function download(format: "skills" | "plugin") {
    setDownloading(format);
    const result = await downloadZip(pluginDownloadUrl(job.id, version, format));
    setDownloading(null);
    if (!result.ok) toast.error(result.message);
  }

  function onTabKey(e: React.KeyboardEvent, index: number) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = TOOLS[(index + step + TOOLS.length) % TOOLS.length].id;
    setTool(next);
    document.getElementById(`${tabsId}-${next}`)?.focus();
  }

  const step = "flex flex-wrap items-center gap-x-3 gap-y-2";
  const spinner = <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />;
  const skillsFolder = `the download\u2019s skills folder (${skills})`;
  return (
    <section aria-labelledby="agent-result-heading" className="glass rounded-[1.75rem] p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 basis-72">
          <p className="text-sm font-medium text-success">Your skills are ready</p>
          <h2 id="agent-result-heading" className="mt-0.5 text-xl font-semibold text-balance">
            {setup?.name ?? job.plugin.displayName}
          </h2>
          {setup?.description && <p className="mt-1 text-sm text-pretty text-muted-foreground">{setup.description}</p>}
          <p className="mt-2 text-xs text-muted-foreground">
            {skills} {skills === 1 ? "skill" : "skills"}
            {files > 0 && `, ${files} ${files === 1 ? "file" : "files"}`} and their instructions, in one zip.
          </p>
        </div>
        <Button size="lg" onClick={() => void download("skills")} disabled={downloading !== null} aria-busy={downloading === "skills" || undefined}>
          {downloading === "skills" ? spinner : <Download className="size-4" aria-hidden />}
          Download skills<span className="sr-only">{`, version ${version}`}</span>
        </Button>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 id={`${tabsId}-label`} className="text-sm font-semibold">
          Use them in
        </h3>
        <div role="tablist" aria-labelledby={`${tabsId}-label`} className="inline-flex rounded-full bg-black/5 p-1 dark:bg-white/10">
          {TOOLS.map((t, i) => {
            const on = tool === t.id;
            return (
              <button
                key={t.id}
                id={`${tabsId}-${t.id}`}
                type="button"
                role="tab"
                aria-selected={on}
                aria-controls={`${tabsId}-panel`}
                tabIndex={on ? 0 : -1}
                onClick={() => setTool(t.id)}
                onKeyDown={(e) => onTabKey(e, i)}
                className={cn(
                  "min-h-9 rounded-full px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60",
                  on ? "bg-white text-foreground shadow-sm dark:bg-white/15" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      <div id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-${tool}`} className="mt-4">
        {tool === "chatgpt" && (
          <>
            <p className="text-xs text-muted-foreground">As a workspace agent. Needs ChatGPT Business, Enterprise or Edu, with agent building turned on by your admin.</p>
            <ol className="mt-3 flex list-decimal flex-col gap-3 pl-5 text-sm marker:font-semibold marker:text-primary">
              <li>
                <div className={step}>
                  <span>In ChatGPT, open Agents, choose Create, and paste the builder brief into the chat.</span>
                  {setup && <CopyButton label="Copy builder brief" text={setup.builderBrief} />}
                </div>
              </li>
              <li>
                <div className={step}>
                  <span>Open the agent&apos;s settings and replace the Instructions.</span>
                  {setup && <CopyButton label="Copy instructions" text={setup.instructions} />}
                </div>
                {setup && (
                  <div className={cn(step, "mt-2")}>
                    <span className="text-muted-foreground">Set the name, description and conversation starters:</span>
                    <CopyButton label="Name" text={setup.name} />
                    <CopyButton label="Description" text={setup.description} />
                    <CopyButton label="Starters" text={setup.starters.join("\n")} />
                  </div>
                )}
              </li>
              <li>Under Skills, choose Add skill, then Upload, once for each zip in {skillsFolder}.</li>
              {files > 0 && <li>Under Files, upload everything in the download&apos;s files folder ({files}).</li>}
              <li>Try it with a conversation starter, then share it with your team.</li>
            </ol>
          </>
        )}
        {tool === "claude" && (
          <ol className="flex list-decimal flex-col gap-3 pl-5 text-sm marker:font-semibold marker:text-primary">
            <li>In Claude, open Settings, then Capabilities, and turn on Create and edit files and Skills.</li>
            <li>Under Skills, choose Upload skill, once for each zip in {skillsFolder}.</li>
            <li>Ask for the task in your own words and attach your latest files. Claude picks the skills up on its own.</li>
            <li className="list-none text-muted-foreground">
              <div className={step}>
                <span>Prefer one upload? The Claude plugin holds every skill.</span>
                <Button variant="outline" size="sm" onClick={() => void download("plugin")} disabled={downloading !== null} aria-busy={downloading === "plugin" || undefined}>
                  {downloading === "plugin" ? spinner : <Download className="size-4" aria-hidden />}
                  Download Claude plugin
                </Button>
              </div>
            </li>
          </ol>
        )}
        {tool === "other" && (
          <ol className="flex list-decimal flex-col gap-3 pl-5 text-sm marker:font-semibold marker:text-primary">
            <li>If the tool takes Agent Skills (a folder with SKILL.md), upload each zip in {skillsFolder} as it is.</li>
            <li>
              <div className={step}>
                <span>If it doesn&apos;t, paste the instructions as its custom or system instructions{files > 0 ? " and attach the files" : ""}.</span>
                {setup && <CopyButton label="Copy instructions" text={setup.instructions} />}
              </div>
            </li>
            <li>The README in the download has these steps too.</li>
          </ol>
        )}
      </div>
    </section>
  );
}

type RebuildProps = Pick<Props, "job" | "aiConfigured" | "canBuild" | "onPluginChange" | "flushSaves">;

/**
 * The end of Fine-tune: changes made there reach the download only through a new version, so the one Rebuild
 * sits here, after them. Shown once the skills have been built; the progress shows at the top of the page.
 */
export function RebuildBar({ job, aiConfigured, canBuild, onPluginChange, flushSaves }: RebuildProps) {
  const [starting, setStarting] = React.useState(false);
  const building = job.plugin.status === "GENERATING";
  if (job.plugin.latestVersion === 0) return null;

  async function rebuild() {
    setStarting(true);
    try {
      await flushSaves();
      const result = await buildAgent(job.id);
      if (!result.ok) return void toast.error(result.message);
      onPluginChange(result.data);
      window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
      <p className="min-w-0 flex-1 basis-64 text-sm text-pretty text-muted-foreground">
        {building
          ? "Building a new version. It shows at the top when it's ready."
          : `Done with your changes? Rebuild to make version ${job.plugin.latestVersion + 1}. Earlier versions stay downloadable.`}
      </p>
      <Button onClick={() => void rebuild()} disabled={starting || building || !aiConfigured || !canBuild} aria-busy={starting || building || undefined}>
        {starting || building ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />}
        Rebuild with these changes
      </Button>
    </div>
  );
}
