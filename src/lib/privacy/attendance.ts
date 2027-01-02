import "server-only";

/** Gives Shruti a week to say who didn't come, before anything is saved or counted. */
export const ATTENDANCE_WAIT_MS = 7 * 24 * 60 * 60 * 1000;

type Event = { eventKind: string; liveAttendance: Array<{ userId: string }> };
type Guest = { userId: string | null; status: string; didNotAttendAt: Date | null };

/** The live room knows who joined an online event, unless it recorded nobody at all. */
export const knowsWhoJoined = (event: Event) =>
  event.eventKind === "online_workshop" && event.liveAttendance.length > 0;

/** Whether someone with a place took part. In person, everyone did unless Shruti says otherwise. */
export function tookPart(event: Event, guest: Guest) {
  if (knowsWhoJoined(event))
    return event.liveAttendance.some(({ userId }) => userId === guest.userId);
  return guest.status !== "cancelled" && !guest.didNotAttendAt;
}
