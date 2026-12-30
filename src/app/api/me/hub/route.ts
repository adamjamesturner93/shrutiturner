import { requireSessionUser } from "@/lib/api/auth-user";
import { getClientHub } from "@/lib/dashboard/hub-service";
import { domainErrorResponse } from "@/lib/api/domain-error";
export async function GET() {
  try {
    const user = await requireSessionUser();
    return Response.json(await getClientHub(user.id), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return domainErrorResponse(error);
  }
}
