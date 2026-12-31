import type { ExerciseClearanceStatus } from "@prisma/client";

export function currentClearanceStatus(
  clearance: {
    status: ExerciseClearanceStatus;
    healthRevision: string | null;
    confirmedAt: Date | null;
  } | null,
  revision: string | null
): ExerciseClearanceStatus {
  if (!clearance?.confirmedAt || !revision || clearance.healthRevision !== revision)
    return "pending_confirmation";
  return clearance.status;
}
export function exerciseCleared(status: ExerciseClearanceStatus) {
  return status === "cleared" || status === "cleared_with_considerations";
}
export const clearanceLabels: Record<ExerciseClearanceStatus, string> = {
  pending_confirmation: "Complete your health check before training.",
  ready: "Your health information is waiting for clearance.",
  pending_review: "Your health information is waiting for review.",
  cleared: "Cleared for exercise",
  cleared_with_considerations: "Cleared for exercise with considerations",
  not_cleared: "You are not currently cleared for exercise. Please contact your coach.",
};
/** What an admin sees for each person. */
export const adminClearanceLabels: Record<ExerciseClearanceStatus, string> = {
  pending_confirmation: "Health check not finished",
  ready: "Ready to clear, nothing declared",
  pending_review: "Needs your review",
  cleared: "Cleared",
  cleared_with_considerations: "Cleared with considerations",
  not_cleared: "Not cleared",
};
export function awaitingClearance(status: ExerciseClearanceStatus) {
  return status === "ready" || status === "pending_review";
}
