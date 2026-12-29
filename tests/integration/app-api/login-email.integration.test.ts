import { randomUUID } from "node:crypto";
import { render } from "@react-email/render";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.fn();
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  connection: async () => undefined,
}));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/turnstile", () => ({ verifyTurnstileToken: async () => true }));
vi.mock("@/lib/postmark/client", () => ({
  sendPostmarkReactEmail: send,
  getNotificationInbox: () => "alerts@example.test",
}));

const { db } = await import("@/lib/db");
const { env } = await import("@/lib/env");
const { sendAppLoginCode } = await import("@/lib/app-api/login");
const { requestEmailChange } = await import("@/lib/account/account-service");
const sendCodeRoute = await import("@/app/api/auth/send-code/route");
const registerRoute = await import("@/app/api/auth/register/route");

const domain = `@login-email-${randomUUID()}.example.test`;
const makeEmail = () => `${randomUUID()}${domain}`;
const makeUser = () => db.user.create({ data: { email: makeEmail(), firstName: "Sam" } });
const post = (route: { POST: (request: Request) => Promise<Response> }, body: object) =>
  route.POST(
    new Request("http://localhost/api/auth/test", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": randomUUID() },
      body: JSON.stringify(body),
    })
  );

/** The one login code email that was sent, as the reader would get it. */
async function sentEmail() {
  const emails = send.mock.calls.map(([email]) => email).filter(({ tag }) => tag === "auth-code");
  expect(emails).toHaveLength(1);
  const [email] = emails;
  const code = /\b\d{6}\b/.exec(email.textBody)?.[0];
  expect(code).toBeDefined();
  return { ...email, code, html: await render(email.react) };
}

beforeEach(() => {
  send.mockReset();
  env.NEXT_PUBLIC_E2E_TEST_MODE = "0";
});
afterAll(async () => {
  const email = { endsWith: domain };
  await db.authChallenge.deleteMany({ where: { email } });
  await db.user.deleteMany({ where: { email } });
  await db.$disconnect();
});

describe("login code emails", () => {
  it("adds the button, its link and no click tracking for the app", async () => {
    const { email } = await makeUser();
    await sendAppLoginCode(email, randomUUID());

    const { code, html, textBody, trackLinks } = await sentEmail();
    const link = `https://shrutiturner.co.uk/app/login#code=${code}`;
    expect(html).toMatch(
      new RegExp(`<a[^>]*href="${link}"[^>]*>(?:<[^>]+>|\\s)*Log in to the app`)
    );
    expect(html).toContain(
      "This button only works on the phone you asked from. On another device, type the code instead."
    );
    expect(textBody).toContain(link);
    expect(textBody).toContain(`Your login code is ${code}.`);
    expect(trackLinks).toBe("None");
  });

  it.each([
    [
      "website login",
      async () => {
        const { email } = await makeUser();
        expect((await post(sendCodeRoute, { email })).status).toBe(200);
      },
    ],
    [
      "sign-up",
      async () => {
        const response = await post(registerRoute, {
          firstName: "Sam",
          lastName: "Lee",
          email: makeEmail(),
          dob: "1990-01-01",
          agreeToTerms: true,
          agreeToHealth: true,
        });
        expect(response.status).toBe(200);
      },
    ],
    [
      "email change",
      async () => {
        const { id } = await makeUser();
        await requestEmailChange(id, makeEmail());
      },
    ],
  ])("leaves the %s email as it was", async (_name, ask) => {
    await ask();
    const { code, html, textBody, trackLinks } = await sentEmail();
    expect(html).not.toContain("/app/login");
    expect(html).not.toContain("Log in to the app");
    expect(textBody).toBe(`Your login code is ${code}. It expires in 10 minutes.`);
    expect(trackLinks).toBeUndefined();
  });
});
