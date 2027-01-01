import { NextResponse } from "next/server";
import { handleApiRoute } from "@/lib/api/route";
import { teachingError } from "@/lib/retreats/teaching-route";
import { getMemberFileLink } from "@/lib/retreats/workshop-files";

/** Checks the booking, then sends the browser to a link that works for five minutes. */
export const GET = handleApiRoute(
  async ({ sessionUser }, context) => {
    const { bookingId, fileId } = await (
      context as { params: Promise<{ bookingId: string; fileId: string }> }
    ).params;
    try {
      const response = NextResponse.redirect(
        await getMemberFileLink(bookingId, sessionUser!.id, fileId),
        303
      );
      response.headers.set("Cache-Control", "no-store");
      return response;
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "user" }
);
