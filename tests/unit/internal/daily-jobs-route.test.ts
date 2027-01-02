import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const runScheduledJobMock = vi.fn();
const getRegisteredJobMock = vi.fn();
const env = { CRON_SECRET: "cron-secret" as string | undefined };

vi.mock("@/lib/admin/scheduled-job-service", () => ({ runScheduledJob: runScheduledJobMock }));
vi.mock("@/lib/env", () => ({ env }));
vi.mock("@/lib/jobs/registry", () => ({
  DAILY_JOBS: ["first", "second"],
  getRegisteredJob: getRegisteredJobMock,
}));

const { GET } = await import("@/app/api/internal/jobs/daily/route");
const call = (secret: string) =>
  GET(
    new Request("http://localhost/api/internal/jobs/daily", {
      headers: { authorization: `Bearer ${secret}` },
    })
  );

describe("daily jobs route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.CRON_SECRET = "cron-secret";
    getRegisteredJobMock.mockReturnValue({ run: vi.fn() });
    runScheduledJobMock.mockResolvedValue({ result: {} });
  });

  it("refuses callers without the secret, or when none is set", async () => {
    expect((await call("wrong")).status).toBe(401);
    env.CRON_SECRET = undefined;
    expect((await call("undefined")).status).toBe(401);
    expect(runScheduledJobMock).not.toHaveBeenCalled();
  });

  it("runs the remaining jobs when one fails, and reports the failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    runScheduledJobMock.mockRejectedValueOnce(new Error("no"));
    const response = await call("cron-secret");
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      ok: false,
      jobs: { first: "failed", second: "succeeded" },
    });
  });

  it("is the address Vercel calls once a day", () => {
    const { crons } = JSON.parse(readFileSync("vercel.json", "utf8"));
    expect(crons).toEqual([
      { path: "/api/internal/jobs/daily", schedule: "0 8 * * *" },
      // Separate, so that it still notices when the first one doesn't run.
      { path: "/api/internal/jobs/check", schedule: "0 20 * * *" },
    ]);
  });
});
