// apps/web/src/app/api/v1/prompt-bot/sessions/[id]/answers/[questionId]/follow-ups/[followUpId]/route.ts
import { NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { FOLLOW_UP_ANSWER_LIMIT, FOLLOW_UP_OPTION_LIMIT, FOLLOW_UP_QUESTION_LIMIT, MAX_FOLLOW_UP_OPTIONS } from "@/lib/prompt-bot/follow-ups";
import { saveFollowUpAnswer } from "@/lib/prompt-bot/follow-up-store";
import { errorResponse, successResponse, validationErrorResponse } from "@/lib/api/response";

type Ctx = { params: Promise<{ id: string; questionId: string; followUpId: string }> };
// The question travels with the answer, so an answer to a question a check replaced meanwhile is added back, not lost.
const Body = z.object({
  answer: z.string().max(FOLLOW_UP_ANSWER_LIMIT),
  question: z.string().max(FOLLOW_UP_QUESTION_LIMIT).optional(),
  options: z.array(z.string().max(FOLLOW_UP_OPTION_LIMIT)).max(MAX_FOLLOW_UP_OPTIONS).optional(),
});

/** Saves the person's answer to one follow-up question; the next check scores it with its topic. */
export async function PUT(req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user) return errorResponse("Authentication required", "UNAUTHORIZED", 401);
  const { id, questionId, followUpId } = await params;
  // Follow-up ids are always server-made UUIDs.
  if (!z.string().uuid().safeParse(followUpId).success) return errorResponse("Follow-up question not found", "NOT_FOUND", 404);
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return validationErrorResponse(parsed.error);
  const outcome = await saveFollowUpAnswer(user.id, id, questionId, { id: followUpId, ...parsed.data });
  if (outcome === "missing") return errorResponse("Follow-up question not found", "NOT_FOUND", 404);
  if (outcome === "full") {
    return errorResponse("This topic already has as many quick answers as it can hold. Add the detail to the topic's answer box.", "FOLLOW_UPS_FULL", 409);
  }
  return successResponse({ saved: true });
}
