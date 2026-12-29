import { apiOk } from "@/lib/api/route";
import { preferencesSchema } from "@/lib/app-api/contract";
import { handleAppUserRoute, parseAppBody } from "@/lib/app-api/route";
import { getAppUser, updateAppPreferences } from "@/lib/app-api/user";

export const PATCH = handleAppUserRoute(async ({ request, user }) => {
  await updateAppPreferences(user.id, await parseAppBody(request, preferencesSchema));
  return apiOk({ user: await getAppUser(user.id) });
});
