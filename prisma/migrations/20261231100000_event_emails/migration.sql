-- Two new tables. Nothing existing is changed.
CREATE TABLE "EventEmailSend" (
  "key" TEXT NOT NULL,
  "retreatDateId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EventEmailSend_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "EventEmailSend_retreatDateId_idx" ON "EventEmailSend"("retreatDateId");
ALTER TABLE "EventEmailSend" ADD CONSTRAINT "EventEmailSend_retreatDateId_fkey"
  FOREIGN KEY ("retreatDateId") REFERENCES "RetreatDate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "EventMessage" (
  "id" TEXT NOT NULL,
  "retreatDateId" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'message',
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  "sentCount" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "EventMessage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EventMessage_retreatDateId_createdAt_idx" ON "EventMessage"("retreatDateId", "createdAt");
CREATE INDEX "EventMessage_completedAt_idx" ON "EventMessage"("completedAt");
ALTER TABLE "EventMessage" ADD CONSTRAINT "EventMessage_retreatDateId_fkey"
  FOREIGN KEY ("retreatDateId") REFERENCES "RetreatDate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
