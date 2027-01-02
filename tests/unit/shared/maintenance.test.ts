import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/maintenance/route";
import { maintenanceRewrites } from "@/lib/maintenance.mjs";

const KEY = "abcdefghijklmnopqrstuvwx1234";
const url = (query = "") => `https://shrutiturner.co.uk/api/maintenance${query}`;

afterEach(() => vi.unstubAllEnvs());

describe("maintenance mode", () => {
  it("changes nothing unless it is turned on", () => {
    expect(maintenanceRewrites({})).toEqual([]);
    expect(maintenanceRewrites({ MAINTENANCE_MODE: "off", MAINTENANCE_KEY: KEY })).toEqual([]);
  });

  it("lets people past only with a long enough key", () => {
    const [withKey] = maintenanceRewrites({ MAINTENANCE_MODE: "on", MAINTENANCE_KEY: KEY });
    expect(withKey).toMatchObject({ missing: [{ type: "cookie", value: KEY }] });
    for (const weak of [undefined, "", "short", `${KEY}.*`]) {
      const [rule] = maintenanceRewrites({ MAINTENANCE_MODE: "on", MAINTENANCE_KEY: weak });
      expect(rule).not.toHaveProperty("missing");
    }
  });

  it("asks senders to try again, and shows visitors a page", async () => {
    vi.stubEnv("MAINTENANCE_MODE", "on");
    const webhook = POST(new Request(url(), { method: "POST" }));
    expect(webhook.status).toBe(503);
    expect(webhook.headers.get("retry-after")).toBe("1800");
    expect(await webhook.json()).toMatchObject({ error: { code: "MAINTENANCE" } });

    const page = await GET(new Request(url(), { headers: { accept: "text/html" } }));
    expect(page.status).toBe(503);
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(await page.text()).toContain("<h1>Back soon</h1>");
  });

  it("remembers the right key and refuses a wrong one", async () => {
    vi.stubEnv("MAINTENANCE_MODE", "on");
    vi.stubEnv("MAINTENANCE_KEY", KEY);
    const right = await GET(new Request(url(`?key=${KEY}`)));
    expect(right.status).toBe(307);
    expect(right.headers.get("set-cookie")).toMatch(/maintenance_check=.*Secure; HttpOnly/i);
    const wrong = await GET(new Request(url(`?key=${KEY.replace("a", "b")}`)));
    expect(wrong.status).toBe(503);
    expect(wrong.headers.get("set-cookie")).toBeNull();
  });

  it("does nothing if someone opens it while the site is running", async () => {
    vi.stubEnv("MAINTENANCE_KEY", KEY);
    const response = await GET(new Request(url(`?key=${KEY}`)));
    expect(response.headers.get("location")).toBe("https://shrutiturner.co.uk/");
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});
