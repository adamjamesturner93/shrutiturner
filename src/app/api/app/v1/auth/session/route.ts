import { apiOk } from "@/lib/api/route";
import { loginSchema } from "@/lib/app-api/contract";
import { logInToApp } from "@/lib/app-api/login";
import { handleAppRoute, handleAppUserRoute, parseAppBody } from "@/lib/app-api/route";
import { revokeAppSession } from "@/lib/app-api/sessions";
import { getAppUser } from "@/lib/app-api/user";

export const POST = handleAppRoute(async ({ request, requestIp }) => {
  const input = await parseAppBody(request, loginSchema);
  const { token, expiresAt, userId } = await logInToApp({ ...input, ip: requestIp });
  return apiOk({ token, expiresAt: expiresAt.toISOString(), user: await getAppUser(userId) });
});

export const DELETE = handleAppUserRoute(async ({ user }) => {
  await revokeAppSession(user.sessionId);
  return apiOk({ loggedOut: true });
});
