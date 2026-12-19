import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isAiConfigured } from "@/lib/ai/config";
import { loadSessionView } from "@/lib/prompt-bot/sessions";
import { skillBriefStatus } from "@/lib/prompt-bot/skill-from-prompt";
import { loadJobView } from "@/lib/skills/jobs/jobs";
import { maxJobFileBytes } from "@/lib/skills/jobs/storage";
import { NotConfigured } from "@/components/prompt-bot/not-configured";
import { SessionSteps } from "./session-steps";

export default async function PromptBotSessionPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const { sessionId } = await params;
  const view = await loadSessionView(sessionId, user!.id);
  if (!view) notFound();
  if (!isAiConfigured()) return <NotConfigured isAdmin={user!.role === "ADMIN"} />;
  // The skill built from this prompt, if there is one, opens as steps 2–3 on this page.
  const status = await skillBriefStatus(view, user!.id);
  const job = status ? await loadJobView(status.jobId, user!.id) : null;
  return (
    <SessionSteps
      initial={view}
      initialJob={job}
      promptChanged={status?.stale ?? false}
      aiConfigured={isAiConfigured()}
      isAdmin={user!.role === "ADMIN"}
      maxFileBytes={maxJobFileBytes()}
    />
  );
}
