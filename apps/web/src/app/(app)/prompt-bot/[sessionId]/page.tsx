import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { isAiConfigured } from "@/lib/ai/config";
import { prisma } from "@/lib/db/prisma";
import { loadSessionView } from "@/lib/prompt-bot/sessions";
import { composePromptContext, contextHash } from "@/lib/prompt-bot/skill-from-prompt";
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
  const linked = await prisma.skillJob.findFirst({
    where: { sourceSessionId: view.id, userId: user!.id },
    select: { id: true, sourceContextHash: true },
  });
  const job = linked ? await loadJobView(linked.id, user!.id) : null;
  return (
    <SessionSteps
      initial={view}
      initialJob={job}
      promptChanged={Boolean(linked?.sourceContextHash && linked.sourceContextHash !== contextHash(composePromptContext(view)))}
      aiConfigured={isAiConfigured()}
      isAdmin={user!.role === "ADMIN"}
      maxFileBytes={maxJobFileBytes()}
    />
  );
}
