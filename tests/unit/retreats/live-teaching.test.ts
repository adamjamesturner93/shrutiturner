import { describe, expect, it, vi } from "vitest";
import { toCsv, toCsvCell } from "@/lib/csv";
import { getLiveTeaching } from "@/lib/retreats/educational-settings";

vi.mock("@/lib/db", () => ({ db: {} }));
const { buildRetreatParticipantPermissions } = await import("@/lib/retreats/live-service");

const event = {
  educationalFeatures: true,
  attendeesMayUnmute: false,
  captionsEnabled: true,
  qaEnabled: true,
  chatEnabled: true,
};

describe("live teaching permissions", () => {
  it("gives other workshops none of the teaching settings, whatever their columns say", () => {
    expect(getLiveTeaching({ ...event, educationalFeatures: false })).toBeNull();
    expect(getLiveTeaching(event)).toEqual({
      attendeesMayUnmute: false,
      captions: true,
      questions: true,
      chat: true,
    });
  });

  it("withholds the microphone in both views until a host allows it", () => {
    const send = (mode: "gallery" | "presenter", attendeesMayUnmute: boolean) =>
      buildRetreatParticipantPermissions({
        mode,
        focusedPresenterUserId: "host",
        teaching: getLiveTeaching({ ...event, attendeesMayUnmute }),
      }).canSend;
    for (const mode of ["gallery", "presenter"] as const) {
      expect(send(mode, false)).toEqual(["video"]);
      expect(send(mode, true)).toEqual(["video", "audio"]);
    }
  });

  it("lets attendees see a helper's shared screen only in taught workshops", () => {
    const base = (teaching: ReturnType<typeof getLiveTeaching>) =>
      buildRetreatParticipantPermissions({
        mode: "presenter",
        focusedPresenterUserId: "host",
        teaching,
      });
    expect(base(getLiveTeaching(event)).canReceive).toMatchObject({
      base: { video: false, screenVideo: true, screenAudio: true },
    });
    expect(base(null).canReceive).toMatchObject({
      base: { video: false, screenVideo: false, screenAudio: false },
    });
    expect(base(null).canSend).toEqual(["video", "audio"]);
  });
});

describe("spreadsheet export", () => {
  it.each(["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", "\r=1", "  =1"])(
    "stops %j running as a formula",
    (value) => expect(toCsvCell(value)).toBe(`"'${value}"`)
  );
  it("keeps commas, quotes, new lines and accents in one cell", () => {
    expect(toCsv([["Zoë, “hi”", 'say "yes"\nnow']])).toBe('\uFEFF"Zoë, “hi”","say ""yes""\nnow"');
  });
});
