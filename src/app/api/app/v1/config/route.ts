import { apiOk, handleApiRoute } from "@/lib/api/route";
import { APP_MINIMUM_VERSION } from "@/lib/app-api/contract";

export const GET = handleApiRoute(async () => apiOk({ minimumVersion: APP_MINIMUM_VERSION }));
