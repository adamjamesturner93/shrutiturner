import { z } from "zod";

/** What Daily allows by default, and the ticket limit for every other kind of event. */
export const STANDARD_CAPACITY_LIMIT = 200;
export const MAX_ROOM_SIZE = 1000;
/** Recordings are kept this long, so no replay can last longer. */
export const RECORDING_RETENTION_DAYS = 365;

export const educationalDefaultsSchema = z.object({
  includesExercise: z.boolean().default(false),
  recordingAutoStart: z.boolean().default(true),
  attendeesMayUnmute: z.boolean().default(false),
  captionsEnabled: z.boolean().default(true),
  qaEnabled: z.boolean().default(true),
  reservedPlaces: z.number().int().min(1).max(50).default(4),
  peoplePerPage: z.number().int().min(2).max(49).nullable().default(12),
});

export const educationalSettingsSchema = educationalDefaultsSchema.required().extend({
  capacity: z.number().int().min(1).max(MAX_ROOM_SIZE),
  isRecorded: z.boolean(),
  replayAccessDurationDays: z.number().int().min(1).max(RECORDING_RETENTION_DAYS),
  chatEnabled: z.boolean(),
});

export type EducationalDefaults = Required<z.infer<typeof educationalDefaultsSchema>>;
export type EducationalSettings = Required<z.infer<typeof educationalSettingsSchema>>;

/** What Shruti chooses while creating a workshop. Places are set beside the price. */
export const newWorkshopSettingsSchema = educationalSettingsSchema.omit({ capacity: true });
export type NewWorkshopSettings = Omit<EducationalSettings, "capacity">;

type EducationalEvent = {
  educationalFeatures: boolean;
  requiresOfferingClearance: boolean;
};

/**
 * Whether attendees need a date of birth, health agreements and clearance. Only an educational
 * workshop without exercise goes without them.
 */
export function needsExerciseChecks(event: EducationalEvent) {
  return !(event.educationalFeatures && !event.requiresOfferingClearance);
}

export type LiveTeaching = {
  attendeesMayUnmute: boolean;
  captions: boolean;
  questions: boolean;
  chat: boolean;
};

/** Live teaching settings, or null for every other workshop, whose room must not change. */
export function getLiveTeaching(event: {
  educationalFeatures: boolean;
  attendeesMayUnmute: boolean;
  captionsEnabled: boolean;
  qaEnabled: boolean;
  chatEnabled: boolean;
}): LiveTeaching | null {
  if (!event.educationalFeatures) return null;
  return {
    attendeesMayUnmute: event.attendeesMayUnmute,
    captions: event.captionsEnabled,
    questions: event.qaEnabled,
    chat: event.chatEnabled,
  };
}

/** The most tickets an event can sell. */
export function getCapacityLimit(
  event: { educationalFeatures: boolean; reservedPlaces: number },
  verifiedRoomSize: number
) {
  return event.educationalFeatures
    ? Math.max(verifiedRoomSize - event.reservedPlaces, 0)
    : STANDARD_CAPACITY_LIMIT;
}

/** The size of the live room, including the host and helpers. */
export function getRoomSize(event: {
  educationalFeatures: boolean;
  capacity: number;
  reservedPlaces: number;
}) {
  return event.capacity + (event.educationalFeatures ? event.reservedPlaces : 4);
}

/** Shown before booking and again before joining. It must match what is actually recorded. */
export const VOICE_RECORDING_NOTICE =
  "This workshop will be recorded, including discussion. If you speak, your voice will be in the replay, which other people who booked can watch. Your camera and name won't be shown.";

export type EducationalPublicDetails = {
  /** False for a talk, where nobody is asked about their health. */
  includesExercise: boolean;
  replayAccessDays: number | null;
  captions: boolean;
};

/** What buyers are told about the recording, replay and captions before they pay. */
export function getEducationalBookingNotes(details: EducationalPublicDetails) {
  const { replayAccessDays: days } = details;
  return [
    ...(days
      ? [
          VOICE_RECORDING_NOTICE,
          `You can watch the replay for ${days} ${days === 1 ? "day" : "days"} after it is published.`,
        ]
      : ["This workshop won't be recorded, so there is no replay."]),
    details.captions
      ? "Live captions will be available during the workshop."
      : "Live captions won't be available.",
  ];
}
