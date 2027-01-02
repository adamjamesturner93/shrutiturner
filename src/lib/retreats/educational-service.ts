import "server-only";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { getVerifiedRoomSize } from "@/lib/admin/platform-settings-service";
import { db } from "@/lib/db";
import { enableRoomRecording, resizeSessionRoom } from "@/lib/daily/service";
import {
  educationalSettingsSchema,
  getCapacityLimit,
  getRoomSize,
} from "@/lib/retreats/educational-settings";
import { syncAttendeePermissions } from "@/lib/retreats/live-service";
import {
  countReservedGuests,
  getAdminRetreatDetail,
  lockRetreatDate,
} from "@/lib/retreats/service";

/**
 * Saves an educational workshop's settings. Once places are taken, the promises buyers relied on
 * are kept: recording cannot be switched on and replay access cannot be shortened or removed.
 */
export async function updateEducationalSettings(input: {
  retreatDateId: string;
  actorUserId: string;
  settings: unknown;
}) {
  const settings = educationalSettingsSchema.parse(input.settings);
  const { includesExercise, ...columns } = settings;

  const before = await db.$transaction(
    async (tx) => {
      await lockRetreatDate(tx, input.retreatDateId);
      const event = await tx.retreatDate.findUnique({ where: { id: input.retreatDateId } });
      if (!event) throw new Error("NOT_FOUND");
      if (!event.educationalFeatures) throw new Error("NOT_EDUCATIONAL_WORKSHOP");
      if (["cancelled", "completed"].includes(event.status) || event.liveRoomState === "ended")
        throw new Error("EVENT_FINISHED");

      const limit = getCapacityLimit(
        { educationalFeatures: true, reservedPlaces: settings.reservedPlaces },
        await getVerifiedRoomSize(tx)
      );
      if (settings.capacity > limit) throw new Error("CAPACITY_ABOVE_ROOM");
      const helpers = await tx.retreatDateInstructorAssignment.count({
        where: { retreatDateId: event.id },
      });
      if (settings.reservedPlaces < helpers + 1) throw new Error("RESERVED_BELOW_HELPERS");
      const booked = await countReservedGuests(tx, event.id);
      if (settings.capacity < booked) throw new Error("CAPACITY_BELOW_BOOKINGS");
      if (booked > 0) {
        if (settings.isRecorded && !event.isRecorded) throw new Error("RECORDING_PROMISED_OFF");
        if (
          event.isRecorded &&
          (!settings.isRecorded ||
            settings.replayAccessDurationDays < (event.replayAccessDurationDays ?? 0))
        )
          throw new Error("REPLAY_PROMISED");
      }

      // Enlarge the room first, so a place can never be sold that the room would refuse.
      if (event.dailyRoomName && getRoomSize({ ...event, ...columns }) > getRoomSize(event))
        await resizeSessionRoom(event.dailyRoomName, getRoomSize({ ...event, ...columns }));
      if (event.dailyRoomName && settings.isRecorded && !event.isRecorded)
        await enableRoomRecording(event.dailyRoomName);

      await tx.retreatDate.update({
        where: { id: event.id },
        data: { ...columns, requiresOfferingClearance: includesExercise },
      });
      await tx.retreatRoomOption.updateMany({
        where: { retreatDateId: event.id },
        data: { capacity: settings.capacity, availableSpots: settings.capacity },
      });
      await tx.retreatInventoryPool.updateMany({
        where: { retreatDateId: event.id, inventoryType: "online_live_place" },
        data: { totalQuantity: settings.capacity },
      });
      await createAdminActionLog(
        {
          actorUserId: input.actorUserId,
          actionType: "educational_settings_updated",
          targetType: "retreat_date",
          targetId: event.id,
          oldValueJson: {
            capacity: event.capacity,
            reservedPlaces: event.reservedPlaces,
            peoplePerPage: event.peoplePerPage,
            includesExercise: event.requiresOfferingClearance,
            isRecorded: event.isRecorded,
            recordingAutoStart: event.recordingAutoStart,
            replayAccessDurationDays: event.replayAccessDurationDays,
            attendeesMayUnmute: event.attendeesMayUnmute,
            captionsEnabled: event.captionsEnabled,
            qaEnabled: event.qaEnabled,
            chatEnabled: event.chatEnabled,
          },
          newValueJson: settings,
        },
        tx
      );
      return event;
    },
    { timeout: 20000 }
  );

  const roomSize = getRoomSize({ ...before, ...columns });
  if (before.dailyRoomName && roomSize < getRoomSize(before)) {
    // A room that stays too large is harmless, because tickets already stop at the new limit.
    await resizeSessionRoom(before.dailyRoomName, roomSize).catch((error) =>
      console.error("Could not shrink the live room", error)
    );
  }
  if (
    before.liveRoomState === "started" &&
    before.attendeesMayUnmute !== settings.attendeesMayUnmute
  )
    await syncAttendeePermissions({ ...before, ...columns });
  return getAdminRetreatDetail(input.retreatDateId);
}
