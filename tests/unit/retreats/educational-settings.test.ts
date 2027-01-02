import { describe, expect, it } from "vitest";
import { fitGallery } from "@/lib/daily/gallery-layout";
import {
  getCapacityLimit,
  getEducationalBookingNotes,
  getRoomSize,
  needsExerciseChecks,
  VOICE_RECORDING_NOTICE,
} from "@/lib/retreats/educational-settings";

describe("educational workshop settings", () => {
  it("skips health checks only for an educational workshop without exercise", () => {
    const check = (educationalFeatures: boolean, requiresOfferingClearance: boolean) =>
      needsExerciseChecks({ educationalFeatures, requiresOfferingClearance });
    expect(check(true, false)).toBe(false);
    expect(check(true, true)).toBe(true);
    // An existing event keeps its setup checks even when clearance was turned off for it.
    expect(check(false, false)).toBe(true);
    expect(check(false, true)).toBe(true);
  });

  it("limits educational tickets to the room, and leaves other events at 200", () => {
    expect(getCapacityLimit({ educationalFeatures: true, reservedPlaces: 4 }, 300)).toBe(296);
    expect(getCapacityLimit({ educationalFeatures: true, reservedPlaces: 4 }, 200)).toBe(196);
    expect(getCapacityLimit({ educationalFeatures: false, reservedPlaces: 4 }, 300)).toBe(200);
  });

  it("keeps today's four spare places for existing workshops", () => {
    expect(getRoomSize({ educationalFeatures: false, capacity: 30, reservedPlaces: 10 })).toBe(34);
    expect(getRoomSize({ educationalFeatures: true, capacity: 30, reservedPlaces: 10 })).toBe(40);
  });

  it("says plainly whether there is a recording, replay and captions", () => {
    expect(
      getEducationalBookingNotes({ includesExercise: false, replayAccessDays: 30, captions: true })
    ).toEqual([
      VOICE_RECORDING_NOTICE,
      "You can watch the replay for 30 days after it is published.",
      "Live captions will be available during the workshop.",
    ]);
    expect(
      getEducationalBookingNotes({
        includesExercise: false,
        replayAccessDays: null,
        captions: false,
      })
    ).toEqual([
      "This workshop won't be recorded, so there is no replay.",
      "Live captions won't be available.",
    ]);
  });

  it("limits people per page only when an event asks for it", () => {
    expect(fitGallery(1600, 900, 60).pageSize).toBeGreaterThan(12);
    expect(fitGallery(1600, 900, 60, 12).pageSize).toBe(12);
    expect(fitGallery(320, 300, 60, 12).pageSize).toBeLessThan(12);
  });
});
