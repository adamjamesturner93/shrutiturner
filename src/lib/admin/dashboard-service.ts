import { getEventAdminTodos } from "@/lib/admin/event-todos";
import type { AdminDashboardSummaryDto } from "@/lib/api/types";
import { listAdminCoachingApplications } from "@/lib/coaching/service";
import { sortCoachingAdminTodos } from "@/lib/coaching/operations";

export async function getAdminDashboardSummary(): Promise<AdminDashboardSummaryDto> {
  const [coachingApplications, eventTodos] = await Promise.all([
    listAdminCoachingApplications(),
    getEventAdminTodos(),
  ]);
  return {
    coachingTodos: sortCoachingAdminTodos(coachingApplications.flatMap((row) => row.todos)),
    eventTodos,
  };
}
