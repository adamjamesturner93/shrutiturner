import type { AdminDashboardSummaryDto } from "@/lib/api/types";
import { listAdminCoachingApplications } from "@/lib/coaching/service";
import { sortCoachingAdminTodos } from "@/lib/coaching/operations";

export async function getAdminDashboardSummary(): Promise<AdminDashboardSummaryDto> {
  const coachingApplications = await listAdminCoachingApplications();
  return {
    coachingTodos: sortCoachingAdminTodos(coachingApplications.flatMap((row) => row.todos)),
  };
}
