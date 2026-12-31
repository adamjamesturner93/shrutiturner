import "server-only";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { db } from "@/lib/db";
import { ejectRoomParticipant, listRoomParticipants } from "@/lib/daily/service";
import { displayName } from "@/lib/retreats/live-service";
import { lockRetreatDate } from "@/lib/retreats/service";

export type WorkshopHelperDto = { userId: string; name: string; email: string };

export async function listWorkshopHelpers(retreatDateId: string): Promise<WorkshopHelperDto[]> {
  const helpers = await db.retreatDateInstructorAssignment.findMany({
    where: { retreatDateId },
    include: {
      user: { select: { firstName: true, lastName: true, name: true, email: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  return helpers.map(({ userId, user }) => ({
    userId,
    name: displayName(user),
    email: user.email || "",
  }));
}

/** Gives someone with an account the host controls for one workshop, and nothing else. */
export async function addWorkshopHelper(input: {
  retreatDateId: string;
  actorUserId: string;
  email: string;
}) {
  const email = input.email.trim();
  await db.$transaction(async (tx) => {
    await lockRetreatDate(tx, input.retreatDateId);
    const event = await tx.retreatDate.findUnique({ where: { id: input.retreatDateId } });
    if (!event?.educationalFeatures) throw new Error("NOT_FOUND");
    const user = email
      ? await tx.user.findFirst({
          where: { email: { equals: email, mode: "insensitive" }, emailVerified: { not: null } },
          select: { id: true },
        })
      : null;
    if (!user) throw new Error("NO_ACCOUNT");
    const key = { retreatDateId: event.id, userId: user.id };
    if (
      await tx.retreatDateInstructorAssignment.findUnique({
        where: { retreatDateId_userId: key },
      })
    )
      return;
    // One reserved place is the presenter's. A helper beyond that could fill a paid place.
    const helpers = await tx.retreatDateInstructorAssignment.count({
      where: { retreatDateId: event.id },
    });
    if (helpers + 1 >= event.reservedPlaces) throw new Error("NO_RESERVED_PLACE");
    await tx.retreatDateInstructorAssignment.create({ data: key });
    await createAdminActionLog(
      {
        actorUserId: input.actorUserId,
        actionType: "workshop_helper_added",
        targetType: "retreat_date",
        targetId: event.id,
        newValueJson: { userId: user.id },
      },
      tx
    );
  });
  return listWorkshopHelpers(input.retreatDateId);
}

export async function removeWorkshopHelper(input: {
  retreatDateId: string;
  actorUserId: string;
  userId: string;
}) {
  const { count } = await db.retreatDateInstructorAssignment.deleteMany({
    where: { retreatDateId: input.retreatDateId, userId: input.userId },
  });
  if (count) {
    await createAdminActionLog({
      actorUserId: input.actorUserId,
      actionType: "workshop_helper_removed",
      targetType: "retreat_date",
      targetId: input.retreatDateId,
      oldValueJson: { userId: input.userId },
    });
    // Otherwise attendees would keep waiting to see someone who has gone.
    await db.retreatDate.updateMany({
      where: { id: input.retreatDateId, focusedPresenterUserId: input.userId },
      data: { focusedPresenterUserId: null },
    });
    const event = await db.retreatDate.findUnique({
      where: { id: input.retreatDateId },
      select: { dailyRoomName: true, liveRoomState: true },
    });
    // Someone already in the room keeps their controls until they are taken out of it.
    if (event?.dailyRoomName && event.liveRoomState !== "ended")
      try {
        const { participants } = await listRoomParticipants(event.dailyRoomName);
        for (const participant of participants)
          if (participant.userId === input.userId)
            await ejectRoomParticipant(event.dailyRoomName, participant.sessionId);
      } catch (error) {
        console.error("Could not take a removed helper out of the room", error);
      }
  }
  return listWorkshopHelpers(input.retreatDateId);
}
