-- Every existing event keeps "educationalFeatures" = false, so nothing changes for it.
ALTER TABLE "RetreatDate"
  ADD COLUMN "educationalFeatures" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "recordingAutoStart" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "attendeesMayUnmute" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "captionsEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "qaEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "reservedPlaces" INTEGER NOT NULL DEFAULT 4,
  ADD COLUMN "peoplePerPage" INTEGER;

ALTER TABLE "PlatformSetting" ADD COLUMN "verifiedRoomSize" INTEGER NOT NULL DEFAULT 200;

-- Starts switched off. Turn it on from Saved formats once live teaching and replays are ready.
INSERT INTO "RetreatFormatPreset" (
  "id", "name", "description", "eventKind", "starterContentJson",
  "operationalDefaultsJson", "active", "revision", "createdAt", "updatedAt"
) VALUES (
  'format_educational_workshop',
  'Educational workshop',
  'A live online talk or class with slides, questions, captions and an optional replay.',
  'online_workshop',
  '{"schemaVersion":1,"title":"","subtitle":"","shortDescription":"","fullDescription":"","scheduleMarkdown":"- Welcome\n- Teaching with slides\n- Questions and discussion","atmosphereDescription":"","audienceDescription":"","experienceLevel":"","suitableFor":[],"included":[],"notIncluded":[],"whatToBring":[],"foodAndDrinkDescription":"","accommodationDescription":"","durationLabel":"2 hours","gallery":[],"seoTitle":"","seoDescription":""}'::jsonb,
  '{"schemaVersion":1,"timezone":"Europe/London","durationMinutes":120,"capacity":100,"currency":"GBP","pricePence":0,"paymentPolicy":"full_payment","isRecorded":true,"replayAccessDurationDays":30,"chatEnabled":true,"educational":{"includesExercise":false,"recordingAutoStart":true,"attendeesMayUnmute":false,"captionsEnabled":true,"qaEnabled":true,"reservedPlaces":4,"peoplePerPage":12}}'::jsonb,
  false, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
) ON CONFLICT DO NOTHING;
