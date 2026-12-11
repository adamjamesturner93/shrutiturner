import { expect, it, vi } from "vitest";
import { auth } from "@/lib/auth";
import { POST } from "@/app/api/admin/classes/timetables/generate/route";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

it("closes the retired action to authenticated callers", async () => {
  vi.mocked(auth).mockResolvedValueOnce({ user: { id: "owner", role: "admin" } } as never);
  const response = await POST(
    new Request("http://localhost/api/admin/classes/timetables/generate", { method: "POST" })
  );
  expect(response.status).toBe(410);
  expect(await response.json()).toMatchObject({ error: { code: "CLASS_OFFER_RETIRED" } });
});

it("requires a session", async () => {
  vi.mocked(auth).mockResolvedValueOnce(null as never);
  expect(
    (
      await POST(
        new Request("http://localhost/api/admin/classes/timetables/generate", { method: "POST" })
      )
    ).status
  ).toBe(401);
});
