import "server-only";

import { db } from "@/lib/db";
import { isOwnerAdminRole, isStaffAdminRole } from "@/lib/authz/roles";

export async function isAssignedInstructorForRetreatDate(userId: string, retreatDateId: string) {
  const assignment = await db.retreatDateInstructorAssignment.findUnique({
    where: {
      retreatDateId_userId: {
        retreatDateId,
        userId,
      },
    },
    select: { id: true },
  });
  return Boolean(assignment);
}

export async function canManageRetreatDate(userId: string, retreatDateId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!user) return false;
  if (isStaffAdminRole(user.role)) return true;
  return isAssignedInstructorForRetreatDate(userId, retreatDateId);
}

export async function canViewReplayAsset(userId: string, replayAssetId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!user) return false;
  if (isOwnerAdminRole(user.role)) return true;

  const entitlement = await db.replayEntitlement.findFirst({
    where: {
      replayAssetId,
      userId,
      revokedAt: null,
    },
    select: { id: true },
  });
  if (entitlement) return true;

  const asset = await db.replayAsset.findUnique({
    where: { id: replayAssetId },
    select: { retreatDateId: true },
  });
  if (!asset?.retreatDateId) return false;
  return isAssignedInstructorForRetreatDate(userId, asset.retreatDateId);
}
