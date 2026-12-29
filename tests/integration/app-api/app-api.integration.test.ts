import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const work: Array<() => unknown> = [];
const sendCode = vi.fn();
let requestHeaders = new Headers();
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => unknown) => work.push(task),
  connection: async () => undefined,
}));
vi.mock("next/headers", () => ({
  headers: async () => requestHeaders,
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => undefined }),
}));
vi.mock("@/lib/auth-code", () => ({ sendAuthCodeEmail: sendCode }));
vi.mock("@/lib/postmark/client", () => ({
  sendPostmarkReactEmail: vi.fn(),
  getNotificationInbox: () => "alerts@example.test",
}));

const { db } = await import("@/lib/db");
const { env } = await import("@/lib/env");
const { issueAuthChallenge } = await import("@/lib/auth-challenge");
const { buildUserExportData, executePrivacyDeletion } = await import("@/lib/privacy/service");
const codeRoute = await import("@/app/api/app/v1/auth/code/route");
const sessionRoute = await import("@/app/api/app/v1/auth/session/route");
const meRoute = await import("@/app/api/app/v1/me/route");
const preferencesRoute = await import("@/app/api/app/v1/me/preferences/route");
const configRoute = await import("@/app/api/app/v1/config/route");

const domain = `@app-${randomUUID()}.example.test`;
const makeEmail = () => `${randomUUID()}${domain}`;
const makeIp = () => `test-${randomUUID()}`;
const users: string[] = [];
async function createUser(values: object = {}) {
  const user = await db.user.create({
    data: { email: makeEmail(), firstName: "Sam", lastName: "Lee", name: "Sam Lee", ...values },
  });
  users.push(user.id);
  return user;
}

type Handler = (request: Request) => Promise<Response>;
async function call(
  handler: Handler,
  { body, token, ip = makeIp() }: { body?: unknown; token?: string; ip?: string } = {}
) {
  const headers = new Headers({ "x-forwarded-for": ip });
  if (token) headers.set("authorization", `Bearer ${token}`);
  requestHeaders = headers;
  const response = await handler(
    new Request("http://localhost/api/app/v1/test", {
      method: "POST",
      headers,
      body: typeof body === "string" ? body : body && JSON.stringify(body),
    })
  );
  const { data, error } = await response.json();
  return { status: response.status, headers: response.headers, data, error };
}

async function requestCode(email: string, ip?: string) {
  sendCode.mockClear();
  const result = await call(codeRoute.POST, { body: { email }, ip });
  for (const task of work.splice(0)) await task();
  return { ...result, code: sendCode.mock.calls[0]?.[1] as string | undefined };
}
const device = { platform: "ios", deviceName: "Sam's phone", appVersion: "1.0.0" };
const logIn = (email: string, code: string, ip?: string) =>
  call(sessionRoute.POST, { body: { email, code, ...device }, ip });
async function getToken(email: string) {
  // Codes issued directly, so these tests do not meet the resend delay.
  await db.authChallenge.updateMany({ where: { email }, data: { sentAt: new Date(0) } });
  const issued = await issueAuthChallenge({ email, purpose: "login" });
  if (!issued.ok) throw new Error("No code");
  const { status, data } = await logIn(email, issued.code);
  expect(status).toBe(200);
  return data.token as string;
}
const wrong = (code: string) => (code === "111111" ? "222222" : "111111");
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

beforeEach(() => {
  env.APP_REVIEW_EMAIL = undefined;
  env.APP_REVIEW_CODE = undefined;
});
afterAll(async () => {
  await db.authChallenge.deleteMany({ where: { email: { endsWith: domain } } });
  await db.adminActionLog.deleteMany({ where: { actorUserId: { in: users } } });
  await db.privacyRequest.deleteMany({ where: { userId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
});

describe("asking for a code", () => {
  it("answers the same with or without an account, and only emails real accounts", async () => {
    const known = await createUser();
    const deleted = await createUser({ deletedAt: new Date() });
    const unknown = makeEmail();

    const sent = await requestCode(` ${known.email.toUpperCase()} `);
    expect(sent.status).toBe(200);
    expect(sent.data).toEqual({ sent: true, retryAfterSeconds: 60 });
    expect(sent.code).toMatch(/^\d{6}$/);

    for (const email of [unknown, deleted.email]) {
      const other = await requestCode(email);
      expect([other.status, other.data]).toEqual([sent.status, sent.data]);
      expect(sendCode).not.toHaveBeenCalled();
    }
    expect(await db.user.findUnique({ where: { email: unknown } })).toBeNull();
  });

  it("does not look up the account until after it has answered", async () => {
    const { email } = await createUser();
    await call(codeRoute.POST, { body: { email } });
    expect(await db.authChallenge.count({ where: { email, consumedAt: null } })).toBe(0);
    expect(work.splice(0)).toHaveLength(1);
  });

  it("applies the same resend delay to everyone", async () => {
    for (const email of [(await createUser()).email, makeEmail()]) {
      await requestCode(email);
      const again = await requestCode(email);
      expect(again.status).toBe(429);
      expect(again.error.code).toBe("TOO_MANY_REQUESTS");
      expect(again.error.details.retryAfterSeconds).toBeGreaterThan(55);
      expect(again.error.details.retryAfterSeconds).toBeLessThanOrEqual(60);
    }
  });

  it("does not reveal that the website has just sent a code", async () => {
    const { email, id } = await createUser();
    const website = await issueAuthChallenge({ email, userId: id, purpose: "login" });
    const { status, code } = await requestCode(email);
    expect([status, code]).toEqual([200, undefined]);
    expect((await logIn(email, website.ok ? website.code : "")).status).toBe(200);
  });

  it("limits requests for one email, and from one address", async () => {
    const email = makeEmail();
    for (let i = 0; i < 5; i++) {
      expect((await requestCode(email)).status).toBe(200);
      await db.authChallenge.updateMany({
        where: { email },
        data: { sentAt: new Date(Date.now() - 61_000) },
      });
    }
    expect((await requestCode(email)).status).toBe(429);

    const ip = makeIp();
    const statuses = await Promise.all(
      Array.from({ length: 21 }, () => call(codeRoute.POST, { body: { email: makeEmail() }, ip }))
    );
    work.length = 0;
    expect(statuses.filter(({ status }) => status === 429)).toHaveLength(1);
  });

  it("removes old counts", async () => {
    const email = makeEmail();
    await requestCode(email);
    await db.authChallenge.updateMany({
      where: { email },
      data: { consumedAt: new Date(Date.now() - 25 * 3600_000) },
    });
    await requestCode(makeEmail());
    expect(await db.authChallenge.count({ where: { email } })).toBe(0);
  });
});

describe("logging in", () => {
  it("returns a token once and stores only its hash", async () => {
    const user = await createUser();
    const { code } = await requestCode(user.email);
    const { status, data, headers } = await logIn(user.email, code!);
    expect(status).toBe(200);
    expect(headers.get("cache-control")).toBe("private, no-store");
    expect(Object.keys(data).sort()).toEqual(["expiresAt", "token", "user"]);
    expect(Buffer.from(data.token, "base64url")).toHaveLength(32);
    const days = (new Date(data.expiresAt).getTime() - Date.now()) / 86400_000;
    expect(Math.round(days)).toBe(90);

    const [row] = await db.appSession.findMany({ where: { userId: user.id } });
    expect(row).toMatchObject({ ...device, tokenHash: hash(data.token) });
    expect(JSON.stringify(row)).not.toContain(data.token);
    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.emailVerified).not.toBeNull();
  });

  it("refuses wrong, used and expired codes, and unknown and deleted accounts, alike", async () => {
    const user = await createUser();
    const { code } = await requestCode(user.email);
    const results = [await logIn(user.email, wrong(code!)), await logIn(user.email, "nonsense")];
    expect((await logIn(user.email, code!)).status).toBe(200);
    results.push(await logIn(user.email, code!));

    const late = await createUser();
    const { code: lateCode } = await requestCode(late.email);
    await db.authChallenge.updateMany({
      where: { email: late.email, consumedAt: null },
      data: { expiresAt: new Date(0) },
    });
    results.push(await logIn(late.email, lateCode!));

    results.push(await logIn(makeEmail(), "123456"));
    const gone = await createUser();
    const { code: goneCode } = await requestCode(gone.email);
    await db.user.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    results.push(await logIn(gone.email, goneCode!));

    for (const result of results) {
      expect(result.status).toBe(400);
      expect(result.error).toEqual({
        code: "INVALID_CODE",
        message: "That code is not valid. Request a new one.",
      });
    }
  });

  it("stops accepting a code after too many wrong attempts", async () => {
    const { email } = await createUser();
    const { code } = await requestCode(email);
    for (let i = 0; i < 3; i++) await logIn(email, wrong(code!));
    expect((await logIn(email, code!)).error.code).toBe("INVALID_CODE");
  });

  it("does not accept sign-up or email-change codes", async () => {
    const { email } = await createUser();
    for (const purpose of ["signup", "email_change"] as const) {
      const issued = await issueAuthChallenge({ email, purpose });
      expect((await logIn(email, issued.ok ? issued.code : "")).error.code).toBe("INVALID_CODE");
    }
  });

  it("limits attempts for known and unknown emails", async () => {
    for (const email of [(await createUser()).email, makeEmail()]) {
      for (let i = 0; i < 10; i++) expect((await logIn(email, "000000")).status).toBe(400);
      const blocked = await logIn(email, "000000");
      expect([blocked.status, blocked.error.code]).toEqual([429, "TOO_MANY_REQUESTS"]);
      expect(blocked.error.details.retryAfterSeconds).toBeGreaterThan(800);
    }
  });

  it("keeps the five newest devices", async () => {
    const { email, id } = await createUser();
    const tokens: string[] = [];
    for (let i = 0; i < 6; i++) tokens.push(await getToken(email));
    expect(await db.appSession.count({ where: { userId: id } })).toBe(5);
    expect((await call(meRoute.GET, { token: tokens[0] })).status).toBe(401);
    for (const token of tokens.slice(1))
      expect((await call(meRoute.GET, { token })).status).toBe(200);
  });
});

describe("the store reviewer login", () => {
  const code = "493817";
  it("is off unless both settings are present", async () => {
    const { email } = await createUser();
    expect((await logIn(email, code)).status).toBe(400);
    env.APP_REVIEW_EMAIL = email;
    expect((await logIn(email, code)).status).toBe(400);
    env.APP_REVIEW_EMAIL = undefined;
    env.APP_REVIEW_CODE = code;
    expect((await logIn(email, code)).status).toBe(400);
  });

  it("works for that account only, sends no email and is still limited", async () => {
    const reviewer = await createUser();
    const other = await createUser();
    env.APP_REVIEW_EMAIL = reviewer.email;
    env.APP_REVIEW_CODE = code;
    const asked = await requestCode(reviewer.email);
    expect([asked.status, asked.code]).toEqual([200, undefined]);
    expect((await logIn(reviewer.email, code)).status).toBe(200);
    expect((await logIn(other.email, code)).status).toBe(400);
    for (let i = 0; i < 9; i++) await logIn(reviewer.email, "000000");
    expect((await logIn(reviewer.email, code)).status).toBe(429);
  });

  it.each(["admin", "owner_admin"])("never works for %s", async (role) => {
    const { email } = await createUser({ role });
    env.APP_REVIEW_EMAIL = email;
    env.APP_REVIEW_CODE = code;
    expect((await logIn(email, code)).status).toBe(400);
  });
});

describe("using a token", () => {
  it("refuses missing, unknown, expired and revoked tokens, and deleted accounts", async () => {
    const { email, id } = await createUser();
    expect((await call(meRoute.GET)).status).toBe(401);
    expect((await call(meRoute.GET, { token: "a".repeat(43) })).error.code).toBe("UNAUTHORIZED");

    const expired = await getToken(email);
    await db.appSession.updateMany({
      where: { tokenHash: hash(expired) },
      data: { expiresAt: new Date(Date.now() - 1) },
    });
    expect((await call(meRoute.GET, { token: expired })).status).toBe(401);

    const token = await getToken(email);
    expect((await call(sessionRoute.DELETE, { token })).data).toEqual({ loggedOut: true });
    expect((await call(meRoute.GET, { token })).status).toBe(401);

    const last = await getToken(email);
    await db.user.update({ where: { id }, data: { deletedAt: new Date() } });
    expect((await call(meRoute.GET, { token: last })).status).toBe(401);
  });

  it("extends the login at most once a day", async () => {
    const token = await getToken((await createUser()).email);
    const where = { tokenHash: hash(token) };
    const set = (hoursAgo: number) =>
      db.appSession.update({
        where,
        data: {
          lastUsedAt: new Date(Date.now() - hoursAgo * 3600_000),
          expiresAt: new Date(Date.now() + 10 * 86400_000),
        },
      });
    const before = await set(23);
    await call(meRoute.GET, { token });
    expect(await db.appSession.findUnique({ where })).toEqual(before);
    await set(25);
    await call(meRoute.GET, { token });
    const after = await db.appSession.findUniqueOrThrow({ where });
    expect(after.lastUsedAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(after.expiresAt.getTime()).toBeGreaterThan(Date.now() + 89 * 86400_000);
  });

  it("is refused by the website's own user and admin routes, even for staff", async () => {
    const token = await getToken((await createUser({ role: "owner_admin" })).email);
    expect((await call(meRoute.GET, { token })).status).toBe(200);
    const routes: Handler[] = [
      (await import("@/app/api/me/route")).GET as Handler,
      (await import("@/app/api/me/privacy/delete/route")).POST as Handler,
      (await import("@/app/api/admin/members/route")).GET as Handler,
    ];
    for (const route of routes) expect((await call(route, { token })).status).toBe(401);
  });
});

describe("the profile", () => {
  it("returns only the agreed fields", async () => {
    const user = await createUser({ dob: new Date("1990-01-01"), ethnicity: "Private" });
    const token = await getToken(user.email);
    const { data, headers } = await call(meRoute.GET, { token });
    expect(headers.get("cache-control")).toBe("private, no-store");
    expect(data).toEqual({
      user: {
        id: user.id,
        firstName: "Sam",
        lastName: "Lee",
        email: user.email,
        timezone: "Europe/London",
        dateFormat: "DD/MM/YYYY",
        preferences: { theme: "system", accent: "green" },
      },
    });
  });

  it("saves changes and keeps the website name in step", async () => {
    const user = await createUser();
    const token = await getToken(user.email);
    const body = { firstName: " Alex ", timezone: "Asia/Kolkata", dateFormat: "YYYY-MM-DD" };
    const { data } = await call(meRoute.PATCH, { token, body });
    expect(data.user).toMatchObject({ ...body, firstName: "Alex", lastName: "Lee" });
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).name).toBe("Alex Lee");

    const change = (value: object) => call(preferencesRoute.PATCH, { token, body: value });
    expect((await change({ accent: "plum" })).data.user.preferences).toEqual({
      theme: "system",
      accent: "plum",
    });
    expect((await change({ theme: "dark" })).data.user.preferences).toEqual({
      theme: "dark",
      accent: "plum",
    });
  });

  it.each([
    ["an unknown field", { firstName: "Alex", role: "owner_admin" }],
    ["a personal field", { dob: "1990-01-01" }],
    ["a made-up timezone", { timezone: "Mars/Base" }],
    ["a timezone offset", { timezone: "+01:00" }],
    ["an unknown date format", { dateFormat: "DD.MM.YY" }],
    ["an empty name", { firstName: " " }],
    ["nothing", {}],
    ["broken JSON", "{"],
  ])("refuses %s", async (_label, body) => {
    const token = await getToken((await createUser()).email);
    const { status, error } = await call(meRoute.PATCH, { token, body });
    expect([status, error.code]).toEqual([400, "BAD_REQUEST"]);
  });

  it("refuses unknown themes, accents and login fields", async () => {
    const token = await getToken((await createUser()).email);
    for (const body of [{ theme: "blue" }, { accent: "red" }, { theme: "dark", size: 1 }])
      expect((await call(preferencesRoute.PATCH, { token, body })).status).toBe(400);
    for (const extra of [{ platform: "web" }, { redirectTo: "/" }]) {
      const body = { email: makeEmail(), code: "123456", ...device, ...extra };
      expect((await call(sessionRoute.POST, { body })).error.code).toBe("BAD_REQUEST");
    }
  });

  it("shares the minimum version without a login", async () => {
    const { status, data } = await call(configRoute.GET);
    expect(status).toBe(200);
    expect(data).toEqual({ minimumVersion: { android: "0.0.0", ios: "0.0.0" } });
  });
});

describe("deleting the account", () => {
  it("removes app data, login codes and every login", async () => {
    const user = await createUser({ pendingEmail: "new@example.test" });
    const [token, second] = [await getToken(user.email), await getToken(user.email)];
    await call(preferencesRoute.PATCH, { token, body: { theme: "dark" } });

    expect((await call(meRoute.DELETE, { token })).data).toEqual({ deleted: true });
    for (const used of [token, second])
      expect((await call(meRoute.GET, { token: used })).status).toBe(401);
    expect(await db.appSession.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.appPreference.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.authChallenge.count({ where: { email: user.email } })).toBe(0);
    const after = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect([after.pendingEmail, Boolean(after.deletedAt)]).toEqual([null, true]);
  });

  it("is refused while a subscription could charge, or under a hold", async () => {
    const user = await createUser();
    const token = await getToken(user.email);
    const subscription = await db.membershipSubscription.create({
      data: {
        userId: user.id,
        plan: "movewell",
        status: "active",
        pricePence: 4000,
        classesPerWeek: 1,
        stripeSubscriptionId: `sub_${randomUUID()}`,
      },
    });
    const blocked = await call(meRoute.DELETE, { token });
    expect([blocked.status, blocked.error.code]).toEqual([409, "ACTIVE_SUBSCRIPTION"]);

    await db.membershipSubscription.delete({ where: { id: subscription.id } });
    await db.user.update({
      where: { id: user.id },
      data: { legalHoldUntil: new Date(Date.now() + 86400_000) },
    });
    const held = await call(meRoute.DELETE, { token });
    expect([held.status, held.error.code]).toEqual([409, "DELETION_BLOCKED"]);
    expect((await call(meRoute.GET, { token })).status).toBe(200);
  });

  it("ends app logins when the website deletes the account", async () => {
    const { id, email } = await createUser();
    const token = await getToken(email);
    await executePrivacyDeletion(id, id);
    expect((await call(meRoute.GET, { token })).status).toBe(401);
  });

  it("includes app data in the privacy export, without the token hash", async () => {
    const { id, email } = await createUser();
    const token = await getToken(email);
    await call(preferencesRoute.PATCH, { token, body: { accent: "rose" } });
    const data = await buildUserExportData(id);
    expect(data.appSessions).toHaveLength(1);
    expect(data.appPreference).toMatchObject({ theme: "system", accent: "rose" });
    expect(JSON.stringify(data)).not.toContain(hash(token));
  });
});
