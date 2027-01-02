-- Keeps each activity's copies together, so that every record has its own 3 years.
ALTER TABLE "ParticipationRecord" ADD COLUMN "activityId" TEXT;
CREATE INDEX "ParticipationRecord_activityId_idx" ON "ParticipationRecord"("activityId");
ALTER TABLE "ParticipationRecord" ADD CONSTRAINT "ParticipationRecord_activityId_fkey"
  FOREIGN KEY ("activityId") REFERENCES "ParticipationRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Added by the previous migration and never used by the live website.
ALTER TABLE "ParticipationPerson" DROP COLUMN "healthWithdrawnAt";

-- Optional choices, such as being counted in the anonymous totals. Every answer is kept.
CREATE TABLE "ConsentChoice" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "scope" TEXT NOT NULL DEFAULT '',
  "agreed" BOOLEAN NOT NULL,
  "statement" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ConsentChoice_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ConsentChoice_userId_purpose_scope_createdAt_idx"
  ON "ConsentChoice"("userId", "purpose", "scope", "createdAt");
CREATE INDEX "ConsentChoice_purpose_scope_idx" ON "ConsentChoice"("purpose", "scope");
ALTER TABLE "ConsentChoice" ADD CONSTRAINT "ConsentChoice_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- This year's health counts so far, and who is already in them. Holds no health answers by person.
CREATE TABLE "HealthTally" (
  "year" INTEGER NOT NULL,
  "service" TEXT NOT NULL,
  "asked" INTEGER NOT NULL,
  "conditionsJson" JSONB NOT NULL,
  CONSTRAINT "HealthTally_pkey" PRIMARY KEY ("year", "service")
);
CREATE TABLE "HealthCounted" (
  "userId" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "service" TEXT NOT NULL,
  CONSTRAINT "HealthCounted_pkey" PRIMARY KEY ("userId", "year", "service")
);
CREATE INDEX "HealthCounted_year_idx" ON "HealthCounted"("year");
ALTER TABLE "HealthCounted" ADD CONSTRAINT "HealthCounted_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
