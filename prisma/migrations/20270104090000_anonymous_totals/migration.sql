-- Adds the anonymous totals. Nothing existing is changed or deleted.
ALTER TABLE "RetreatAttendee" ADD COLUMN "didNotAttendAt" TIMESTAMP(3);
ALTER TABLE "ParticipationPerson" ADD COLUMN "healthWithdrawnAt" TIMESTAMP(3);

CREATE TABLE "EventTotal" (
  "retreatDateId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "service" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "attended" INTEGER,
  "fromLiveRoom" BOOLEAN NOT NULL,
  "healthAsked" BOOLEAN NOT NULL,
  "withCondition" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EventTotal_pkey" PRIMARY KEY ("retreatDateId")
);
CREATE INDEX "EventTotal_startsAt_idx" ON "EventTotal"("startsAt");

CREATE TABLE "YearTotal" (
  "year" INTEGER NOT NULL,
  "service" TEXT NOT NULL,
  "people" INTEGER,
  "healthAsked" BOOLEAN NOT NULL,
  "conditionsJson" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "YearTotal_pkey" PRIMARY KEY ("year", "service")
);

CREATE TABLE "AllTimeTotal" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "lastYear" INTEGER NOT NULL,
  "people" INTEGER NOT NULL,
  "healthPeople" INTEGER NOT NULL,
  "conditionsJson" JSONB NOT NULL,
  CONSTRAINT "AllTimeTotal_pkey" PRIMARY KEY ("id")
);
