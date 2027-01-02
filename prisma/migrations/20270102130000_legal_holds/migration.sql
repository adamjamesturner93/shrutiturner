-- Adds legal holds, and lets Shruti mark two participation records as the same person.
-- Nothing existing is changed.
ALTER TABLE "ParticipationPerson" ADD COLUMN "joinedToId" TEXT;
CREATE INDEX "ParticipationPerson_joinedToId_idx" ON "ParticipationPerson"("joinedToId");
ALTER TABLE "ParticipationPerson" ADD CONSTRAINT "ParticipationPerson_joinedToId_fkey"
  FOREIGN KEY ("joinedToId") REFERENCES "ParticipationPerson"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "LegalHold" (
  "id" TEXT NOT NULL,
  "userId" TEXT,
  "email" TEXT NOT NULL,
  "name" TEXT,
  "reason" TEXT NOT NULL,
  "tellPerson" BOOLEAN NOT NULL DEFAULT true,
  "reviewOn" TIMESTAMP(3) NOT NULL,
  "createdByUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "liftedAt" TIMESTAMP(3),
  "liftedByUserId" TEXT,
  "liftReason" TEXT,
  CONSTRAINT "LegalHold_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LegalHold_userId_idx" ON "LegalHold"("userId");
CREATE INDEX "LegalHold_email_idx" ON "LegalHold"("email");
CREATE INDEX "LegalHold_liftedAt_idx" ON "LegalHold"("liftedAt");
