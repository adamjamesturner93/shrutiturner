import { NextResponse } from "next/server";
import { buildAbsoluteUrl } from "@/lib/app-url";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { buildCalendarInvite } from "@/lib/email";
import { isConfirmedRetreatBooking } from "@/lib/retreats/operations";

// Opened from emails, so every answer that isn't a calendar file is a page rather than an error.
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const session = await auth();
  const userId = session?.user?.id;
  const goTo = (path: string) => NextResponse.redirect(new URL(path, request.url));

  const booking = await db.retreatBooking.findFirst({
    where: { id },
    include: {
      retreatDate: true,
      attendees: { where: { status: "claimed" }, select: { userId: true } },
    },
  });
  const isOnline = booking?.retreatDate.retreatType === "online";
  const bookingPath = `/dashboard/retreats/${encodeURIComponent(id)}${isOnline ? "/live" : ""}`;
  // The live page offers the calendar file again after sign-in.
  if (!userId) return goTo(`/login?redirect=${encodeURIComponent(bookingPath)}`);

  const canOpenBooking =
    booking && (booking.attendeeUserId === userId || booking.purchaserUserId === userId);
  const canAttend = canOpenBooking || booking?.attendees.some((guest) => guest.userId === userId);
  if (
    !booking ||
    !canAttend ||
    !isConfirmedRetreatBooking(booking.bookingStatus) ||
    booking.retreatDate.status === "cancelled"
  ) {
    return goTo(bookingPath);
  }

  const { retreatDate } = booking;
  // A second guest has no page for the shared booking itself.
  const url = buildAbsoluteUrl(isOnline || canOpenBooking ? bookingPath : "/dashboard/events");
  const invite = buildCalendarInvite({
    uid: `event-${retreatDate.id}`,
    updatedAt: retreatDate.updatedAt,
    eventName: retreatDate.retreatTitleSnapshot,
    startTime: retreatDate.startsAt,
    endTime: retreatDate.endsAt,
    description: isOnline ? `Join from My Studio: ${url}` : `View your booking: ${url}`,
    location: isOnline ? "Online, in My Studio" : retreatDate.retreatLocationSnapshot,
    url,
  });
  return new NextResponse(invite, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="booking-${booking.id}.ics"`,
      "Cache-Control": "private, no-store",
    },
  });
}
