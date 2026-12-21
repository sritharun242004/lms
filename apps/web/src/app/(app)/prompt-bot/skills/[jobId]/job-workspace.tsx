"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, Download, Loader2, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type ConfirmDialogHandle } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { NotConfigured } from "@/components/prompt-bot/not-configured";
import { useMatrixAnswers } from "@/components/prompt-bot/use-matrix-answers";
import { readiness } from "@/lib/prompt-bot/scoring";
import { downloadZip } from "@/lib/skills/client";
import { deleteJob, getJob, patchJob, pluginDownloadUrl, saveJobAnswer, scoreJob } from "@/lib/skills/jobs/client";
import type { JobFileView, JobSkillView, JobView, PluginView, TaskQuestionView } from "@/lib/skills/jobs/types";
import { JOB_LIMITS } from "@/lib/skills/limits";
import { cn } from "@/lib/utils";
import {
  canLeaveTask,
  fixedQuestions,
  JOB_STEPS,
  mergePolled,
  nextPollDelay,
  POLL_CAP_MS,
  POLL_FIRST_MS,
  pollKey,
  stepFromHash,
  unansweredCount,
  type JobStep,
} from "./job-steps";
import { AgentBuildPanel, RebuildBar } from "./agent-build-panel";
import { FileLimitContext } from "./file-card";
import { QuestionsPanel } from "./questions-panel";
import { SkillsPanel } from "./skills-panel";
import { TaskPanel, taskShortMessageId } from "./task-panel";

/**
 * Embedded in a Prompt Bot prompt: the prompt page owns the URL hash and deleting, and Back from the first
 * step returns to the prompt.
 */
export type EmbeddedJob = { onBackToPrompt(): void };
/**
 * simple: the one-click view ("Build my skills" and its result) on top, with today's detailed steps
 * folded into "Fine-tune (optional)".
 */
type Props = { initial: JobView; aiConfigured: boolean; isAdmin: boolean; embedded?: EmbeddedJob; simple?: boolean };

/** maxFileBytes: the server's effective per-file upload cap, for every upload box below (defaults to the no-S3 cap). */
export function JobWorkspace({ maxFileBytes = JOB_LIMITS.fileBytes, ...props }: Props & { maxFileBytes?: number }) {
  return (
    <FileLimitContext.Provider value={maxFileBytes}>
      <Workspace {...props} />
    </FileLimitContext.Provider>
  );
}

function Workspace({ initial, aiConfigured, isAdmin, embedded, simple = false }: Props) {
  const router = useRouter();
  const [job, setJob] = React.useState(initial);
  const jobRef = React.useRef(job);
  React.useEffect(() => {
    jobRef.current = job;
  });
  const [description, setDescription] = React.useState(initial.description);
  const [title, setTitle] = React.useState(initial.title);
  const [company, setCompany] = React.useState(initial.company);
  const [editingTitle, setEditingTitle] = React.useState(false);
  /** Set once a rename is committed, so Enter followed by the input's blur saves it only once. */
  const titleCommitted = React.useRef(false);
  const [step, setStep] = React.useState<JobStep>("task");
  const [stalledFor, setStalledFor] = React.useState("");
  /** Set when a poll finds the job gone (deleted in another tab): polling stops and the page says so. */
  const [deleted, setDeleted] = React.useState(false);
  /**
   * Bumped whenever a row starts waiting again (re-analyse, Generate plugin). A poll sent before that
   * would copy the row's older finished state back over it, so its reply is not merged.
   */
  const restarts = React.useRef(0);
  const confirmRef = React.useRef<ConfirmDialogHandle>(null);

  // Without the AI key there is nothing to score with: edits still save, and the bars never report a failure.
  const state = useMatrixAnswers({
    initialAnswers: initial.answers,
    initialRevision: initial.scoreRevision,
    saveAnswer: (questionId, patch, options) => saveJobAnswer(initial.id, questionId, patch, options),
    score: aiConfigured ? (revision) => scoreJob(initial.id, revision) : null,
  });
  // Scoring runs only when asked ("Check answer" / "Check all"). A change to what answers are scored
  // against (description, file analyses) flags the bars as out of date instead of rescoring.
  const { markStale, check, queueSave } = state;

  // The step lives in the URL hash, so reload and Back keep it.
  const isEmbedded = Boolean(embedded);
  React.useEffect(() => {
    if (isEmbedded) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the hash is browser-only state, read after hydration
    setStep(stepFromHash(window.location.hash));
    const read = () => setStep(stepFromHash(window.location.hash));
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [isEmbedded]);
  function go(next: JobStep) {
    setStep(next);
    if (!embedded) window.history.replaceState(null, "", `#${next}`);
  }
  // Moving with the Back/Next buttons at the bottom also brings the new step's top into view.
  function goAndScroll(next: JobStep) {
    go(next);
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  // Questions and Skills stay locked until the description is long enough or the task has questions;
  // a locked step in the URL shows the task step instead.
  const canLeave = canLeaveTask(description, job.questions.length);
  const shown: JobStep = canLeave ? step : "task";
  const stepIndex = JOB_STEPS.findIndex((s) => s.id === shown);
  // Embedded, the Task step is the brief box, so the questions step has no step before it here.
  const prevStep = stepIndex > 0 ? JOB_STEPS[stepIndex - 1] : null;
  const nextStep = stepIndex < JOB_STEPS.length - 1 ? JOB_STEPS[stepIndex + 1] : null;

  // Analysis and generation run after their requests return, so the job is polled while either is running.
  // A hidden tab stops polling until it is shown again; the time hidden doesn't count towards the cap.
  const key = pollKey(job);
  const stalled = key !== "" && stalledFor === key;
  React.useEffect(() => {
    if (!key || deleted) return;
    let cancelled = false;
    let paused = false;
    let timer: ReturnType<typeof setTimeout>;
    let delay = POLL_FIRST_MS;
    let waited = 0;
    const poll = async () => {
      if (document.visibilityState === "hidden") {
        paused = true;
        return;
      }
      const sentAt = restarts.current;
      const result = await getJob(initial.id);
      if (cancelled) return;
      if (!result.ok && result.code === "NOT_FOUND") return setDeleted(true);
      if (result.ok && sentAt === restarts.current) {
        const fresh = result.data;
        const { analysed } = mergePolled(jobRef.current, fresh);
        setJob((current) => mergePolled(current, fresh).job);
        if (analysed) markStale();
      }
      waited += delay;
      if (waited >= POLL_CAP_MS) return setStalledFor(key);
      delay = nextPollDelay(delay);
      timer = setTimeout(poll, delay);
    };
    const onVisibility = () => {
      if (!paused || document.visibilityState === "hidden") return;
      paused = false;
      void poll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    timer = setTimeout(poll, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [key, deleted, initial.id, markStale]);

  function updateDescription(value: string) {
    setDescription(value);
    markStale();
    queueSave("description", async (options) => {
      const saved = await patchJob(initial.id, { description: value }, options);
      if (!saved.ok) toast.error(saved.message);
    });
  }

  // Saved like the description; the reply carries the plugin's default names, which follow the company.
  function updateCompany(value: string) {
    setCompany(value);
    queueSave("company", async (options) => {
      const saved = await patchJob(initial.id, { company: value }, options);
      if (!saved.ok) return void toast.error(saved.message);
      const { name, nameIsDefault, displayName, displayNameIsDefault } = saved.data.plugin;
      setJob((j) => ({ ...j, company: saved.data.company, plugin: { ...j.plugin, name, nameIsDefault, displayName, displayNameIsDefault } }));
    });
  }

  const onFileChange = React.useCallback(
    (file: JobFileView) => {
      const previous = jobRef.current.files.find((f) => f.id === file.id);
      if (file.analysisStatus === "PENDING") restarts.current += 1;
      setJob((j) => ({
        ...j,
        files: j.files.some((f) => f.id === file.id) ? j.files.map((f) => (f.id === file.id ? file : f)) : [...j.files, file],
      }));
      const analysisChanged = file.analysisStatus === "READY" && (previous?.analysisStatus !== "READY" || previous.analysis !== file.analysis);
      if (analysisChanged) markStale();
    },
    [markStale],
  );

  const onFileRemoved = React.useCallback(
    (fileId: string) => {
      setJob((j) => ({
        ...j,
        files: j.files.filter((f) => f.id !== fileId),
        skills: j.skills.map((s) => (s.fileIds.includes(fileId) ? { ...s, fileIds: s.fileIds.filter((id) => id !== fileId) } : s)),
      }));
      markStale();
    },
    [markStale],
  );

  // Writing questions replaces the question set; files of dropped questions came back as general files.
  // The first set written gets its bars once; afterwards scoring runs only when asked.
  const firstCheck = React.useRef(false);
  const onQuestionsWritten = React.useCallback(
    (view: JobView) => {
      const first = jobRef.current.questions.length === 0 && view.questions.length > 0;
      const fresh = new Map(view.files.map((f) => [f.id, f.questionId]));
      setJob((j) => ({
        ...j,
        questions: view.questions,
        outputType: view.outputType,
        questionsGeneratedAt: view.questionsGeneratedAt,
        files: j.files.map((f) => (fresh.has(f.id) ? { ...f, questionId: fresh.get(f.id) ?? null } : f)),
      }));
      markStale();
      if (first && aiConfigured && !firstCheck.current) {
        firstCheck.current = true;
        void check();
      }
    },
    [aiConfigured, check, markStale],
  );

  /** An added, edited or moved question. Moving one to "Asked each time you use it" makes its files general. */
  const onQuestionChange = React.useCallback(
    (question: TaskQuestionView) => {
      setJob((j) => ({
        ...j,
        questions: j.questions.some((q) => q.id === question.id) ? j.questions.map((q) => (q.id === question.id ? question : q)) : [...j.questions, question],
        files: question.kind === "PER_USE" ? j.files.map((f) => (f.questionId === question.id ? { ...f, questionId: null } : f)) : j.files,
      }));
      markStale();
    },
    [markStale],
  );
  const onQuestionRemoved = React.useCallback(
    (questionId: string) => {
      setJob((j) => ({
        ...j,
        questions: j.questions.filter((q) => q.id !== questionId),
        files: j.files.map((f) => (f.questionId === questionId ? { ...f, questionId: null } : f)),
      }));
      markStale();
    },
    [markStale],
  );

  const onSkillChange = React.useCallback((skill: JobSkillView) => {
    setJob((j) => ({
      ...j,
      skills: j.skills.some((s) => s.id === skill.id) ? j.skills.map((s) => (s.id === skill.id ? skill : s)) : [...j.skills, skill],
    }));
  }, []);
  const onSkillRemoved = React.useCallback((skillId: string) => {
    setJob((j) => ({ ...j, skills: j.skills.filter((s) => s.id !== skillId) }));
  }, []);
  /** Suggest (Create / Redraft) replaces the skills and resets the plugin's names. */
  const onJobChange = React.useCallback((next: JobView) => {
    setJob((j) => ({ ...j, skills: next.skills, suggestedAt: next.suggestedAt, plugin: next.plugin }));
  }, []);
  /** A renamed plugin, or Generate's GENERATING reply: an older poll's finished copy must not overwrite it. */
  const onPluginChange = React.useCallback((plugin: PluginView) => {
    if (plugin.status === "GENERATING") restarts.current += 1;
    setJob((j) => ({ ...j, plugin }));
  }, []);

  function startRename() {
    titleCommitted.current = false;
    setTitle(job.title);
    setEditingTitle(true);
  }

  async function saveTitle(event?: React.FormEvent) {
    event?.preventDefault();
    if (titleCommitted.current) return;
    titleCommitted.current = true;
    setEditingTitle(false);
    const value = title.trim();
    if (!value || value === job.title) return setTitle(job.title);
    const result = await patchJob(job.id, { title: value });
    if (!result.ok) {
      toast.error(result.message);
      return setTitle(job.title);
    }
    setJob((j) => ({ ...j, title: result.data.title }));
    setTitle(result.data.title);
  }

  async function remove() {
    const confirmed = await confirmRef.current?.open({
      title: "Delete this task?",
      description: "This deletes its files, answers, skills and every version. It can't be undone.",
      confirmLabel: "Delete task",
      destructive: true,
    });
    if (!confirmed) return;
    const result = await deleteJob(job.id);
    if (!result.ok) return void toast.error(result.message);
    router.push("/prompt-bot/skills");
  }

  const [downloading, setDownloading] = React.useState(false);
  async function downloadPlugin() {
    if (downloading || job.plugin.latestVersion === 0) return;
    setDownloading(true);
    const result = await downloadZip(pluginDownloadUrl(job.id, job.plugin.latestVersion, "plugin"));
    setDownloading(false);
    if (!result.ok) toast.error(result.message);
  }

  // Only "Answer now" questions are answered and scored; per-use inputs never need answers.
  const fixed = fixedQuestions(job.questions);
  const ready = readiness(fixed.map((q) => state.answerFor(q.id)));
  const gaps = unansweredCount(fixed, state.answerFor);
  const shortId = taskShortMessageId(job.id);
  const canDownload = job.plugin.latestVersion > 0;
  const badges: Record<JobStep, { value: string; label: string } | null> = {
    task: null,
    questions: { value: `${ready.answered} of ${ready.relevant}`, label: "answered" },
    skills: { value: String(job.skills.length), label: "skills" },
  };
  const done: Record<JobStep, boolean> = {
    task: canLeave,
    questions: ready.answered > 0,
    skills: canDownload,
  };

  if (deleted) {
    return (
      <div className="glass mx-auto flex max-w-xl flex-col items-center gap-3 rounded-[1.75rem] px-5 py-10 text-center">
        <h1 className="text-xl font-semibold tracking-tight text-balance">This task was deleted</h1>
        <p className="max-w-md text-sm text-pretty text-muted-foreground">
          It may have been deleted in another tab or window. Its files, answers and skills are gone too.
        </p>
        <Button asChild size="lg" className="mt-1">
          <Link href="/prompt-bot/skills">
            <ArrowLeft className="size-4" aria-hidden />
            Back to your tasks
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          {editingTitle ? (
            <form onSubmit={saveTitle} className="max-w-xl">
              <label htmlFor="job-title" className="sr-only">
                Task title
              </label>
              <Input
                id="job-title"
                autoFocus
                value={title}
                maxLength={JOB_LIMITS.titleChars}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => void saveTitle()}
                className="h-11 text-lg font-semibold"
              />
            </form>
          ) : (
            <div className="flex min-w-0 items-center gap-1">
              <h1 className="truncate text-2xl font-semibold tracking-tight" title={job.title}>
                {job.title}
              </h1>
              <Button variant="ghost" size="icon" aria-label="Rename task" className="size-11 shrink-0 text-muted-foreground hover:text-foreground" onClick={startRename}>
                <Pencil className="size-4" aria-hidden />
              </Button>
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {canDownload && !simple && (
            <Button size="lg" disabled={downloading} aria-busy={downloading || undefined} onClick={() => void downloadPlugin()}>
              {downloading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Download className="size-4" aria-hidden />}
              Download plugin<span className="sr-only">{`, latest version (v${job.plugin.latestVersion})`}</span>
            </Button>
          )}
          {!embedded && <Button
            variant="ghost"
            size="icon"
            aria-label="Delete task"
            className="size-11 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={() => void remove()}
          >
            <Trash2 className="size-4" aria-hidden />
          </Button>}
        </div>
      </header>

      {!aiConfigured && <NotConfigured isAdmin={isAdmin} />}

      {!embedded && aiConfigured && job.sourceSessionId && (
        <p className="rounded-xl bg-primary/5 px-3 py-2 text-sm text-muted-foreground">
          Built from one of your Prompt Bot prompts.{" "}
          <Link href={`/prompt-bot/${job.sourceSessionId}#agent`} className="font-medium text-primary underline underline-offset-2 hover:no-underline dark:text-brand-400">
            Open it with your prompt
          </Link>
        </p>
      )}

      {simple && (
        <AgentBuildPanel
          job={job}
          aiConfigured={aiConfigured}
          canBuild={canLeave}
          onPluginChange={onPluginChange}
          onFileChange={onFileChange}
          onFileRemoved={onFileRemoved}
          flushSaves={state.flushSaves}
        />
      )}
      {simple && !canLeave && (
        <p id={`${shortId}-build`} className="rounded-xl bg-primary/5 px-3 py-2 text-sm text-muted-foreground">
          Describe the task in a few sentences below (at least {JOB_LIMITS.descriptionMinChars} characters) to build your skills.
        </p>
      )}
      <FineTune simple={simple} open={!canLeave}>
      <nav aria-label="Steps">
        <ol className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          {JOB_STEPS.map((s, i) => {
            const current = shown === s.id;
            const locked = !canLeave && s.id !== "task";
            const badge = badges[s.id];
            const complete = done[s.id] && !current;
            return (
              <li key={s.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => go(s.id)}
                  disabled={locked}
                  aria-describedby={locked ? shortId : undefined}
                  aria-current={current ? "step" : undefined}
                  className={cn(
                    "flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-55",
                    current ? "bg-primary text-primary-foreground" : "bg-white/55 text-muted-foreground hover:bg-white/80 hover:text-foreground dark:bg-white/5 dark:hover:bg-white/10",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-full text-xs tabular-nums",
                      current ? "bg-white/20" : complete ? "bg-success/15 text-success" : "bg-black/5 dark:bg-white/10",
                    )}
                  >
                    {complete ? <Check className="size-3" strokeWidth={3} /> : i + 1}
                  </span>
                  {s.label}
                  {complete && <span className="sr-only"> (done)</span>}
                  {badge && (
                    <span className={cn("ml-auto rounded-full px-1.5 sm:ml-0 text-xs tabular-nums", current ? "bg-white/20" : "bg-black/5 dark:bg-white/10")}>
                      {badge.value}
                      <span className="sr-only"> {badge.label}</span>
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div role="status">
        {stalled && (
          <p className="rounded-xl bg-warning/10 px-3 py-2 text-sm">
            Still working. This is taking longer than usual. Refresh this page later to see the result.
          </p>
        )}
      </div>

      <div hidden={shown !== "task"}>
        <TaskPanel
          jobId={job.id}
          description={description}
          company={company}
          aiConfigured={aiConfigured}
          onDescriptionChange={updateDescription}
          onCompanyChange={updateCompany}
        />
      </div>
      <div hidden={shown !== "questions"}>
        <QuestionsPanel
          job={job}
          state={state}
          aiConfigured={aiConfigured}
          visible={shown === "questions"}
          description={description}
          flushSaves={state.flushSaves}
          onQuestionsWritten={onQuestionsWritten}
          onQuestionChange={onQuestionChange}
          onQuestionRemoved={onQuestionRemoved}
          onFileChange={onFileChange}
          onFileRemoved={onFileRemoved}
        />
      </div>
      <div hidden={shown !== "skills"}>
        <SkillsPanel
          job={job}
          gaps={gaps}
          aiConfigured={aiConfigured}
          flushSaves={state.flushSaves}
          queueSave={queueSave}
          onJobChange={onJobChange}
          onPluginChange={onPluginChange}
          onSkillChange={onSkillChange}
          onSkillRemoved={onSkillRemoved}
          simple={simple}
        />
      </div>

      <nav aria-label="Step navigation" className="flex items-center justify-between gap-3">
        {prevStep ? (
          <Button type="button" variant="ghost" onClick={() => goAndScroll(prevStep.id)}>
            <ArrowLeft className="size-4" aria-hidden />
            Back: {prevStep.label}
          </Button>
        ) : embedded ? (
          <Button type="button" variant="ghost" onClick={embedded.onBackToPrompt}>
            <ArrowLeft className="size-4" aria-hidden />
            Back: Prompt
          </Button>
        ) : (
          <span />
        )}
        {nextStep && (
          <Button
            type="button"
            disabled={!canLeave}
            aria-describedby={canLeave ? undefined : shortId}
            onClick={() => goAndScroll(nextStep.id)}
          >
            Next: {nextStep.label}
            <ArrowRight className="size-4" aria-hidden />
          </Button>
        )}
      </nav>
      {simple && (
        <RebuildBar job={job} aiConfigured={aiConfigured} canBuild={canLeave} onPluginChange={onPluginChange} flushSaves={state.flushSaves} />
      )}
      </FineTune>

      <p className="text-center text-xs text-muted-foreground">
        Your task, files and answers are stored in the LMS and sent to Anthropic&apos;s API to build your skills.
      </p>
      <ConfirmDialog ref={confirmRef} />
    </div>
  );
}

/** In the simple view, today's detailed steps sit folded under "Fine-tune (optional)"; otherwise they show as they are. */
function FineTune({ simple, open, children }: { simple: boolean; open: boolean; children: React.ReactNode }) {
  // Opens on arrival when the task still needs describing; after that only the person opens or closes it, so
  // finishing the description never folds it away mid-sentence.
  const [isOpen, setIsOpen] = React.useState(open);
  if (!simple) return <>{children}</>;
  return (
    <details open={isOpen} onToggle={(e) => setIsOpen(e.currentTarget.open)} className="group glass rounded-[1.75rem] px-5 py-4 open:pb-5">
      <summary className="flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 [&::-webkit-details-marker]:hidden">
        <span className="font-semibold">Fine-tune (optional)</span>
        <span className="text-xs text-muted-foreground">
          Answer more questions, add files, or change the skills. Then rebuild at the bottom.
        </span>
      </summary>
      <div className="mt-4 flex flex-col gap-5">{children}</div>
    </details>
  );
}
