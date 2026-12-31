import { apiCreated, apiOk, handleApiRoute, parseJsonBody } from "@/lib/api/route";
import { teachingError } from "@/lib/retreats/teaching-route";
import {
  addChatMessageToQuestions,
  askWorkshopQuestion,
  listWorkshopQuestions,
} from "@/lib/retreats/workshop-questions";

type Context = { params: Promise<{ retreatDateId: string }> };

export const GET = handleApiRoute(
  async ({ sessionUser }, context) => {
    const { retreatDateId } = await (context as Context).params;
    try {
      return apiOk(await listWorkshopQuestions(retreatDateId, sessionUser!.id), {
        headers: { "Cache-Control": "no-store" },
      });
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "user" }
);

export const POST = handleApiRoute(
  async ({ request, sessionUser }, context) => {
    const { retreatDateId } = await (context as Context).params;
    const body = await parseJsonBody<{ text?: unknown; chatMessageId?: unknown } | null>(request);
    const member = { retreatDateId, userId: sessionUser!.id };
    try {
      return apiCreated(
        typeof body?.chatMessageId === "string"
          ? await addChatMessageToQuestions({ ...member, chatMessageId: body.chatMessageId })
          : await askWorkshopQuestion({
              ...member,
              text: typeof body?.text === "string" ? body.text : "",
            })
      );
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "user" }
);
