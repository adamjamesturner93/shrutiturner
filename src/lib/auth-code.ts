import AuthCodeEmail, { APP_LOGIN_NOTE } from "@/emails/auth-code";
import { getCanonicalProductionSiteUrl } from "@/lib/app-url";
import { env } from "@/lib/env";
import { sendPostmarkReactEmail } from "@/lib/postmark/client";

/** Opens the mobile app. Always the live site, on staging too: that is the address the app opens. */
function getAppLoginUrl(code: string) {
  return `${getCanonicalProductionSiteUrl()}/app/login#code=${code}`;
}

/** Set `appLogin` only when the code was asked for in the mobile app: it adds a login button. */
export async function sendAuthCodeEmail(
  email: string,
  code: string,
  expiryMinutes = 10,
  { appLogin = false }: { appLogin?: boolean } = {}
) {
  if (env.NEXT_PUBLIC_E2E_TEST_MODE === "1") {
    return;
  }
  const appLoginUrl = appLogin ? getAppLoginUrl(code) : undefined;
  const text = [
    `Your login code is ${code}. It expires in ${expiryMinutes} minutes.`,
    ...(appLoginUrl ? [`Log in to the app: ${appLoginUrl}`, APP_LOGIN_NOTE] : []),
  ].join("\n\n");

  await sendPostmarkReactEmail({
    to: email,
    subject: "Your login code",
    react: AuthCodeEmail({ code, expiryMinutes, appLoginUrl }),
    textBody: text,
    tag: "auth-code",
    templateKey: "auth-code",
    category: "transactional",
    retryable: false,
    maxAttempts: 1,
    dispatchMode: "immediate_required",
    // Tracking would send the code to Postmark's server and stop the link opening the app.
    ...(appLoginUrl ? { trackLinks: "None" as const } : {}),
  });
}
