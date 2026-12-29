import { after } from "next/server";
import { apiOk } from "@/lib/api/route";
import { codeRequestSchema } from "@/lib/app-api/contract";
import { enforceAppLimit } from "@/lib/app-api/limits";
import { sendAppLoginCode } from "@/lib/app-api/login";
import { handleAppRoute, parseAppBody } from "@/lib/app-api/route";
import { env } from "@/lib/env";

export const POST = handleAppRoute(async ({ request, requestIp }) => {
  const { email } = await parseAppBody(request, codeRequestSchema);
  await enforceAppLimit("app_code_request", email, requestIp);
  // The account is only looked up once the answer has gone, so the time taken reveals nothing.
  after(() => sendAppLoginCode(email, requestIp));
  return apiOk({ sent: true, retryAfterSeconds: env.AUTH_OTP_RESEND_COOLDOWN_SECONDS });
});
