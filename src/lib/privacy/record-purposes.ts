/** Why a private record may be opened. */
export const RECORD_PURPOSES = {
  claim: "A claim",
  complaint: "A complaint",
  request: "A request from the person",
} as const;

export type RecordPurpose = keyof typeof RECORD_PURPOSES;
