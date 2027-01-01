-- New tables, and new columns that are empty or have safe defaults. Nothing existing is changed.
CREATE TYPE "WorkshopResourceRelease" AS ENUM ('at_booking', 'scheduled', 'after_event', 'manual');
CREATE TYPE "WorkshopReplayChatMode" AS ENUM ('hidden', 'timed', 'transcript');

CREATE TABLE "MediaFile" (
  "id" TEXT NOT NULL,
  "pathname" TEXT NOT NULL,
  "fileName" VARCHAR(255) NOT NULL,
  "contentType" TEXT NOT NULL,
  "sizeBytes" BIGINT,
  "uploadedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MediaFile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MediaFile_pathname_key" ON "MediaFile"("pathname");

CREATE TABLE "WorkshopResource" (
  "id" TEXT NOT NULL,
  "retreatDateId" TEXT NOT NULL,
  "mediaFileId" TEXT NOT NULL,
  "title" VARCHAR(200) NOT NULL,
  "release" "WorkshopResourceRelease" NOT NULL DEFAULT 'manual',
  "releaseAt" TIMESTAMP(3),
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkshopResource_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "WorkshopResource_retreatDateId_sortOrder_idx" ON "WorkshopResource"("retreatDateId", "sortOrder");
CREATE INDEX "WorkshopResource_mediaFileId_idx" ON "WorkshopResource"("mediaFileId");

CREATE TABLE "WorkshopReplayMessage" (
  "id" TEXT NOT NULL,
  "retreatDateId" TEXT NOT NULL,
  "chatMessageId" TEXT NOT NULL,
  "senderUserId" TEXT NOT NULL,
  "isHost" BOOLEAN NOT NULL DEFAULT false,
  "text" VARCHAR(1000) NOT NULL,
  "sentAt" TIMESTAMP(3) NOT NULL,
  "hidden" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "WorkshopReplayMessage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkshopReplayMessage_chatMessageId_key" ON "WorkshopReplayMessage"("chatMessageId");
CREATE INDEX "WorkshopReplayMessage_retreatDateId_sentAt_idx" ON "WorkshopReplayMessage"("retreatDateId", "sentAt");
CREATE INDEX "WorkshopReplayMessage_senderUserId_idx" ON "WorkshopReplayMessage"("senderUserId");

ALTER TABLE "ReplayAsset"
  ADD COLUMN "mediaFileId" TEXT,
  ADD COLUMN "deletionWarnedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "ReplayAsset_mediaFileId_key" ON "ReplayAsset"("mediaFileId");

ALTER TABLE "RetreatDate"
  ADD COLUMN "replayPublishedAt" TIMESTAMP(3),
  ADD COLUMN "publishedReplayAssetId" TEXT,
  ADD COLUMN "replayChatMode" "WorkshopReplayChatMode" NOT NULL DEFAULT 'hidden',
  ADD COLUMN "replayChatOffsetSeconds" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "RetreatOnlineAccessEntitlement" ADD COLUMN "replayExtendedUntil" TIMESTAMP(3);

ALTER TABLE "WorkshopResource" ADD CONSTRAINT "WorkshopResource_retreatDateId_fkey"
  FOREIGN KEY ("retreatDateId") REFERENCES "RetreatDate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkshopResource" ADD CONSTRAINT "WorkshopResource_mediaFileId_fkey"
  FOREIGN KEY ("mediaFileId") REFERENCES "MediaFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WorkshopReplayMessage" ADD CONSTRAINT "WorkshopReplayMessage_retreatDateId_fkey"
  FOREIGN KEY ("retreatDateId") REFERENCES "RetreatDate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkshopReplayMessage" ADD CONSTRAINT "WorkshopReplayMessage_senderUserId_fkey"
  FOREIGN KEY ("senderUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReplayAsset" ADD CONSTRAINT "ReplayAsset_mediaFileId_fkey"
  FOREIGN KEY ("mediaFileId") REFERENCES "MediaFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
