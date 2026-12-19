// apps/web/src/app/api/v1/prompt-bot/sessions/[id]/answers/[questionId]/follow-ups/[followUpId]/route.ts
import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { getCurrentUser } from "@/lib/auth";
import { FOLLOW_UP_ANSWER_LIMIT } from "@/lib/prompt-bot/follow-ups";
import { errorResponse, successResponse, validationErrorResponse } from "@/lib/api/response";

type Ctx = { params: Promise<{ id: string; questionId: string; followUpId: string }> };
const Body = z.object({ answer: z.string().max(FOLLOW_UP_ANSWER_LIMIT) });

/** Saves the person's answer to one follow-up question; the next check scores it with its topic. */
export async function PUT(req: NextRequest, { params }: Ctx) {
  const user = await getCurrentUser();
  if (!user) return errorResponse("Authentication required", "UNAUTHORIZED", 401);
  const { id, questionId, followUpId } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return validationErrorResponse(parsed.error);

  // One statement rewrites only this follow-up's answer inside the JSON list, so two answers saved at
  // the same moment can't overwrite each other. The join keeps it to the caller's own session.
  const updated = await prisma.$executeRaw`
    UPDATE "prompt_bot_answers" AS a
    SET "follow_ups" = (
      SELECT jsonb_agg(
        CASE WHEN f->>'id' = ${followUpId} THEN jsonb_set(f, '{answer}', to_jsonb(${parsed.data.answer.trim()}::text)) ELSE f END
        ORDER BY i
      )
      FROM jsonb_array_elements(a."follow_ups") WITH ORDINALITY AS t(f, i)
    )
    FROM "prompt_bot_sessions" AS s
    WHERE a."session_id" = s."id"
      AND s."id" = ${id}
      AND s."user_id" = ${user.id}
      AND a."question_id" = ${questionId}
      AND a."follow_ups" @> jsonb_build_array(jsonb_build_object('id', ${followUpId}::text))
  `;
  const saved = updated > 0;
  if (saved) await prisma.promptBotSession.update({ where: { id }, data: { updatedAt: new Date() } });
  if (!saved) return errorResponse("Follow-up question not found", "NOT_FOUND", 404);
  return successResponse({ saved: true });
}
