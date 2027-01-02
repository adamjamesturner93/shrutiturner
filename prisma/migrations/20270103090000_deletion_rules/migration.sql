-- Adds what the deletion rules need to run safely. Nothing existing is changed or deleted.
CREATE TABLE "InactivityNotice" (
  "userId" TEXT NOT NULL,
  "inactiveSince" TIMESTAMP(3) NOT NULL,
  "deleteOn" TIMESTAMP(3),
  "firstSentAt" TIMESTAMP(3),
  "finalSentAt" TIMESTAMP(3),
  "problem" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InactivityNotice_pkey" PRIMARY KEY ("userId")
);
CREATE INDEX "InactivityNotice_deleteOn_idx" ON "InactivityNotice"("deleteOn");
ALTER TABLE "InactivityNotice" ADD CONSTRAINT "InactivityNotice_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DeletionLog" (
  "id" TEXT NOT NULL,
  "rule" TEXT NOT NULL,
  "count" INTEGER NOT NULL,
  "accountId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeletionLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DeletionLog_createdAt_idx" ON "DeletionLog"("createdAt");

CREATE TABLE "OutsideDeletionTask" (
  "id" TEXT NOT NULL,
  "service" TEXT NOT NULL,
  "instruction" TEXT NOT NULL,
  "name" TEXT,
  "email" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "doneAt" TIMESTAMP(3),
  "doneByUserId" TEXT,
  CONSTRAINT "OutsideDeletionTask_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "OutsideDeletionTask_doneAt_idx" ON "OutsideDeletionTask"("doneAt");
