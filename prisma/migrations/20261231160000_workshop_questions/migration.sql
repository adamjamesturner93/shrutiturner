-- One new type and table. Nothing existing is changed.
CREATE TYPE "WorkshopQuestionStatus" AS ENUM ('open', 'answered', 'dismissed');

CREATE TABLE "WorkshopQuestion" (
  "id" TEXT NOT NULL,
  "retreatDateId" TEXT NOT NULL,
  "askerUserId" TEXT NOT NULL,
  "chatMessageId" TEXT,
  "text" VARCHAR(1000) NOT NULL,
  "status" "WorkshopQuestionStatus" NOT NULL DEFAULT 'open',
  "answer" VARCHAR(4000),
  "sharedText" VARCHAR(1000),
  "sharedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkshopQuestion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkshopQuestion_chatMessageId_key" ON "WorkshopQuestion"("chatMessageId");
CREATE INDEX "WorkshopQuestion_retreatDateId_createdAt_idx" ON "WorkshopQuestion"("retreatDateId", "createdAt");
CREATE INDEX "WorkshopQuestion_askerUserId_createdAt_idx" ON "WorkshopQuestion"("askerUserId", "createdAt");
ALTER TABLE "WorkshopQuestion" ADD CONSTRAINT "WorkshopQuestion_retreatDateId_fkey"
  FOREIGN KEY ("retreatDateId") REFERENCES "RetreatDate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkshopQuestion" ADD CONSTRAINT "WorkshopQuestion_askerUserId_fkey"
  FOREIGN KEY ("askerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
