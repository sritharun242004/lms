import { after, NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { errorResponse, successResponse } from "@/lib/api/response";
import { AiNotConfiguredError, isAiConfigured } from "@/lib/ai/config";
import { aiErrorResponse } from "@/lib/prompt-bot/http";
import { runAutoBuild, startAutoBuild } from "@/lib/skills/jobs/auto-build";
import { EmptyDescriptionError } from "@/lib/skills/jobs/errors";
import { jobErrorResponse, unauthorized } from "@/lib/skills/jobs/http";

type Ctx = { params: Promise<{ id: string }> };

/**
 * "Build my skills": claims the plugin and answers 202 at once; planning and writing run in after()
 * (several Opus calls, longer than a request may take). The page polls the task until it is READY or FAILED.
 */
export async function POST(req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user) return unauthorized();
  if (!isAiConfigured()) return aiErrorResponse(new AiNotConfiguredError());
  const { id } = await params;
  try {
    // { "replan": true } plans the skills again: sent after the brief was rewritten from a changed prompt.
    const body: unknown = await req.json().catch(() => null);
    const replan = typeof body === "object" && body !== null && (body as { replan?: unknown }).replan === true;
    const now = new Date();
    const { plugin, plan } = await startAutoBuild(id, user.id, now, { replan });
    after(() => runAutoBuild(id, user.id, { plan, meteredAt: now }));
    return successResponse(plugin, undefined, 202);
  } catch (error) {
    if (error instanceof EmptyDescriptionError) return errorResponse("Describe the task first.", "EMPTY_DESCRIPTION", 400);
    const mapped = jobErrorResponse(error);
    if (mapped) return mapped;
    throw error;
  }
}
