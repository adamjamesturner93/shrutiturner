-- Adds a last active date, and lasting records of who took part. Nothing existing is changed.
-- Existing accounts start from the moment this runs.
ALTER TABLE "User" ADD COLUMN "lastActiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX "User_lastActiveAt_idx" ON "User"("lastActiveAt");

CREATE TYPE "ParticipationRecordType" AS ENUM ('activity', 'coaching_change', 'health_declaration', 'booking_health', 'exercise_clearance', 'acceptance');

CREATE TABLE "ParticipationPerson" (
  "id" TEXT NOT NULL,
  "userId" TEXT,
  "email" TEXT NOT NULL,
  "nameKey" TEXT NOT NULL,
  "firstName" TEXT,
  "lastName" TEXT,
  "phone" TEXT,
  "dob" TIMESTAMP(3),
  "needsReview" BOOLEAN NOT NULL DEFAULT false,
  "reviewReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ParticipationPerson_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ParticipationPerson_userId_key" ON "ParticipationPerson"("userId");
CREATE INDEX "ParticipationPerson_email_idx" ON "ParticipationPerson"("email");
CREATE INDEX "ParticipationPerson_needsReview_idx" ON "ParticipationPerson"("needsReview");

CREATE TABLE "ParticipationRecord" (
  "id" TEXT NOT NULL,
  "personId" TEXT NOT NULL,
  "type" "ParticipationRecordType" NOT NULL,
  "sourceKey" TEXT NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3),
  "dataJson" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ParticipationRecord_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ParticipationRecord_sourceKey_key" ON "ParticipationRecord"("sourceKey");
CREATE INDEX "ParticipationRecord_personId_type_idx" ON "ParticipationRecord"("personId", "type");
CREATE INDEX "ParticipationRecord_type_endsAt_idx" ON "ParticipationRecord"("type", "endsAt");
ALTER TABLE "ParticipationRecord" ADD CONSTRAINT "ParticipationRecord_personId_fkey"
  FOREIGN KEY ("personId") REFERENCES "ParticipationPerson"("id") ON DELETE CASCADE ON UPDATE CASCADE;
