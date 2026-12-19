// apps/web/src/app/api/v1/prompt-bot/sessions/[id]/skill-job/route.ts
import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { errorResponse, successResponse } from "@/lib/api/response";
import { loadSessionView } from "@/lib/prompt-bot/sessions";
import { refreshSkillBrief, startSkillFromPrompt } from "@/lib/prompt-bot/skill-from-prompt";

/** "Build a skill from this prompt": opens the prompt's skill task, creating it (with its brief) the first time. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return errorResponse("Authentication required", "UNAUTHORIZED", 401);
  const { id } = await params;
  const view = await loadSessionView(id, user.id);
  if (!view) return errorResponse("Session not found", "NOT_FOUND", 404);
  const result = await startSkillFromPrompt(view, user.id);
  if (!result) return errorResponse("Session not found", "NOT_FOUND", 404);
  return successResponse(result, undefined, result.created ? 201 : 200);
}

/** "Update the skill brief": rewrites the prompt's skill brief from the prompt as it is now. */
export async function PATCH(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return errorResponse("Authentication required", "UNAUTHORIZED", 401);
  const { id } = await params;
  const view = await loadSessionView(id, user.id);
  if (!view) return errorResponse("Session not found", "NOT_FOUND", 404);
  const result = await refreshSkillBrief(view, user.id);
  if (!result) return errorResponse("This prompt has no skill yet", "NOT_FOUND", 404);
  if (!result.updated) {
    return errorResponse("Couldn't update the skill brief right now. Your brief is unchanged; try again in a moment.", "BRIEF_NOT_UPDATED", 503);
  }
  return successResponse(result);
}
