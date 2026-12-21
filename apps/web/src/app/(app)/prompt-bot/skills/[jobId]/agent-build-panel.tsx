"use client";
import * as React from "react";
import { Bot, Check, Copy, Download, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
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
 * "Build my ChatGPT agent": one button from a described task to a finished ChatGPT workspace agent, with no
 * questions or review screens. Shows the build's progress, then everything to copy and download.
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
        <AgentResult job={job} rebuilding={starting} onRebuild={() => void build()} canRebuild={aiConfigured && canBuild} />
      ) : (
        <section aria-labelledby="build-agent-heading" className="glass rounded-[1.75rem] p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 flex-1 basis-72 gap-3">
              <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary dark:text-brand-400">
                <Bot className="size-5" />
              </span>
              <div className="min-w-0">
                <h2 id="build-agent-heading" className="text-lg font-semibold">
                  Build your ChatGPT agent
                </h2>
                <p className="mt-0.5 text-sm text-pretty text-muted-foreground">
                  One click writes the agent&apos;s instructions and its skills, ready to set up in ChatGPT. It takes a few minutes.
                </p>
              </div>
            </div>
            {plugin.status !== "FAILED" && (
              <Button size="lg" onClick={() => void build()} disabled={starting || !aiConfigured || !canBuild} aria-busy={starting || undefined}>
                {starting ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Bot className="size-4" aria-hidden />}
                Build my ChatGPT agent
              </Button>
            )}
          </div>
          <div className="mt-5 border-t border-border/60 pt-4">
            <h3 className="text-sm font-medium">Templates or examples (optional)</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Add files the agent should follow, such as a template, a past example or brand guidelines. They&apos;re read before the build.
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

const STAGES = ["Planning the skills", "Writing the skills and the agent's instructions", "Packaging it for ChatGPT"];

function BuildProgress({ planned }: { planned: boolean }) {
  const current = planned ? 1 : 0;
  return (
    <section aria-labelledby="build-progress-heading" className="glass rounded-[1.75rem] p-5 sm:p-6" aria-busy="true">
      <h2 id="build-progress-heading" className="flex items-center gap-2 text-lg font-semibold">
        <Loader2 className="size-5 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
        Building your agent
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

function AgentResult({ job, rebuilding, onRebuild, canRebuild }: { job: JobView; rebuilding: boolean; onRebuild(): void; canRebuild: boolean }) {
  const [downloading, setDownloading] = React.useState<"chatgpt" | "plugin" | null>(null);
  const setup = job.plugin.agentSetup;
  const version = job.plugin.latestVersion;
  // Counted from the version the download holds, not the live task (which Fine-tune may have changed since).
  const built = job.plugin.versions.find((v) => v.version === version);
  const skills = built?.skills ?? job.skills.length;
  const files = built?.originals ?? 0;

  async function download(format: "chatgpt" | "plugin") {
    setDownloading(format);
    const result = await downloadZip(pluginDownloadUrl(job.id, version, format));
    setDownloading(null);
    if (!result.ok) toast.error(result.message);
  }

  const step = "flex flex-wrap items-center gap-x-3 gap-y-2";
  return (
    <section aria-labelledby="agent-result-heading" className="glass rounded-[1.75rem] p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 basis-72">
          <p className="text-sm font-medium text-success">Your agent is ready</p>
          <h2 id="agent-result-heading" className="mt-0.5 text-xl font-semibold text-balance">
            {setup?.name ?? job.plugin.displayName}
          </h2>
          {setup?.description && <p className="mt-1 text-sm text-pretty text-muted-foreground">{setup.description}</p>}
        </div>
        <Button size="lg" onClick={() => void download("chatgpt")} disabled={downloading !== null} aria-busy={downloading === "chatgpt" || undefined}>
          {downloading === "chatgpt" ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Download className="size-4" aria-hidden />}
          Download for ChatGPT<span className="sr-only">{`, version ${version}`}</span>
        </Button>
      </div>

      <h3 className="mt-6 text-sm font-semibold">Set it up in ChatGPT</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">Needs ChatGPT Business, Enterprise or Edu, with agent building turned on by your workspace admin.</p>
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
        <li>
          Under Skills, choose Add skill, then Upload, once for each zip in the download&apos;s skills folder ({skills}).
        </li>
        {files > 0 && <li>Under Files, upload everything in the download&apos;s files folder ({files}).</li>}
        <li>Try it with a conversation starter, then share it with your team.</li>
      </ol>
      {!setup && <p className="mt-3 text-xs text-muted-foreground">The download&apos;s text files hold everything to paste.</p>}

      <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-border/60 pt-4">
        <Button variant="outline" onClick={onRebuild} disabled={!canRebuild || rebuilding} aria-busy={rebuilding || undefined}>
          {rebuilding ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />}
          Rebuild
        </Button>
        <Button variant="ghost" onClick={() => void download("plugin")} disabled={downloading !== null} aria-busy={downloading === "plugin" || undefined}>
          {downloading === "plugin" ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Download className="size-4" aria-hidden />}
          Also download for Claude
        </Button>
      </div>
    </section>
  );
}
