ALTER TABLE "BillingEvent"
  ADD COLUMN "processingToken" TEXT,
  ADD COLUMN "processingUntil" TIMESTAMP(3),
  ADD COLUMN "metricsPending" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "BillingEvent_pending_metrics_idx" ON "BillingEvent" ("processedAt")
  WHERE "metricsPending";
