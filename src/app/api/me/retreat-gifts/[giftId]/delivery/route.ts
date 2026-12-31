import { connection } from "next/server";
import {
  badRequest,
  conflict,
  handleApiRoute,
  notFound,
  parseJsonBody,
  tooManyRequests,
} from "@/lib/api/route";
import { resendMyRetreatGift } from "@/lib/gifts/service";
import { isRateLimited } from "@/lib/rate-limit";

const conflicts: Record<string, string> = {
  GIFT_ALREADY_REDEEMED: "This gift has already been redeemed.",
  GIFT_RECENTLY_SENT: "This gift was sent a moment ago. Please wait a minute and try again.",
  GIFT_NOT_AVAILABLE: "This gift can no longer be sent.",
};

export const POST = handleApiRoute(
  async ({ request, sessionUser }, routeContext?: { params: Promise<{ giftId: string }> }) => {
    await connection();
    const { giftId } = await routeContext!.params;
    const { recipientEmail } = await parseJsonBody<{ recipientEmail?: unknown }>(request);
    if (recipientEmail !== undefined && typeof recipientEmail !== "string")
      throw badRequest("Enter a valid email address.");
    if (
      isRateLimited({
        scope: "gift-delivery",
        key: sessionUser!.id,
        windowMs: 60 * 60_000,
        max: 10,
      })
    )
      throw tooManyRequests("Please wait a while before sending again.");
    try {
      await resendMyRetreatGift({
        giftPurchaseId: giftId,
        userId: sessionUser!.id,
        recipientEmail: typeof recipientEmail === "string" ? recipientEmail : undefined,
      });
      return Response.json({ sent: true });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === "NOT_FOUND") throw notFound("Gift not found.");
      if (code === "INVALID_EMAIL") throw badRequest("Enter a valid email address.");
      if (conflicts[code]) throw conflict(conflicts[code]);
      throw error;
    }
  },
  { auth: "user" }
);
