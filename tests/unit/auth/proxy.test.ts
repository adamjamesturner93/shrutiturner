import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { beforeAll, describe, expect, it } from "vitest";
import { env } from "@/lib/env";
import { config, proxy } from "@/proxy";

const SITE = "https://shrutiturner.co.uk";
const PLAIN = "authjs.session-token";
const SECURE = `__Secure-${PLAIN}`;

beforeAll(() => {
  env.AUTH_SECRET ||= "proxy-test-secret";
});

const login = (role: string, cookie = SECURE, maxAge = 60) =>
  encode({
    token: { id: "someone", sub: "someone", role },
    secret: env.AUTH_SECRET as string,
    salt: cookie,
    maxAge,
  }).then((value) => `${cookie}=${value}`);

async function visit(path: string, cookie?: string) {
  const response = await proxy(
    new NextRequest(`${SITE}${path}`, { headers: cookie ? { cookie } : {} })
  );
  return response.headers.get("location")?.replace(SITE, "") || "stays";
}

describe("private pages", () => {
  it("sends logged-out visitors to login, and back again afterwards", async () => {
    expect(await visit("/admin/retreats?status=open")).toBe(
      "/login?redirect=%2Fadmin%2Fretreats%3Fstatus%3Dopen"
    );
    expect(await visit("/dashboard")).toBe("/login?redirect=%2Fdashboard");
    expect(await visit("/account")).toBe("/login?redirect=%2Faccount");
  });

  it("reads the login cookie under either of its names", async () => {
    for (const name of [PLAIN, SECURE]) {
      expect(await visit("/admin", await login("owner_admin", name))).toBe("stays");
      expect(await visit("/account", await login("student", name))).toBe("stays");
    }
  });

  it("reads a login that the browser had to split into several cookies", async () => {
    const [name, value] = (await login("admin")).split("=");
    const half = Math.ceil(value.length / 2);
    const cookie = `${name}.0=${value.slice(0, half)}; ${name}.1=${value.slice(half)}`;
    expect(await visit("/admin", cookie)).toBe("stays");
  });

  it("keeps clients out of the admin area", async () => {
    expect(await visit("/admin/members", await login("student"))).toBe("/dashboard");
    expect(await visit("/dashboard", await login("student"))).toBe("stays");
  });

  it("doesn't accept an expired or altered login", async () => {
    expect(await visit("/admin", await login("owner_admin", SECURE, -60))).toMatch(/^\/login/);
    expect(await visit("/admin", `${SECURE}=made-up`)).toMatch(/^\/login/);
  });

  it("runs only on private pages, and never on pages fetched ahead of a click", () => {
    const runs = (url: string, headers = {}) =>
      unstable_doesMiddlewareMatch({ config, nextConfig: {}, url, headers });
    for (const url of ["/admin", "/admin/members/1", "/dashboard", "/account"])
      expect(runs(url), url).toBe(true);
    for (const url of ["/", "/retreats", "/login", "/api/me", "/api/admin/audit", "/account-x"])
      expect(runs(url), url).toBe(false);
    expect(runs("/dashboard", { "next-router-prefetch": "1" })).toBe(false);
  });
});
