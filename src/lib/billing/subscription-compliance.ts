import { Prisma, SubscriptionComplianceEventKind } from "@prisma/client";
import { db } from "@/lib/db";

export async function recordSubscriptionComplianceEvent(
  params: {
    userId: string;
    membershipId?: string | null;
    kind: SubscriptionComplianceEventKind;
    status: string;
    channel?: string;
    summary: string;
    metadataJson?: Prisma.InputJsonValue;
    eventAt?: Date;
  },
  tx: Prisma.TransactionClient | typeof db = db
) {
  return tx.subscriptionComplianceEvent.create({
    data: {
      userId: params.userId,
      membershipId: params.membershipId || undefined,
      kind: params.kind,
      status: params.status,
      channel: params.channel || "app",
      summary: params.summary,
      metadataJson: params.metadataJson,
      eventAt: params.eventAt || new Date(),
    },
  });
}
