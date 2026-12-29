import { expect, test } from "@playwright/test";
import { encode } from "next-auth/jwt";
import { db } from "../helpers/db";

test("admin pages send nothing to visitors or members", async ({ playwright, baseURL }) => {
  const date = await db.retreatDate.findFirstOrThrow({ where: { bookings: { some: {} } } });
  const booking = await db.retreatBooking.findFirstOrThrow({ where: { retreatDateId: date.id } });
  const user = await db.user.create({
    data: { email: `not-staff-${Date.now()}@example.test`, role: "student" },
  });
  const session = (role: string) =>
    encode({
      token: { id: user.id, sub: user.id, email: user.email, role },
      secret: process.env.AUTH_SECRET || "development-auth-secret",
      salt: "authjs.session-token",
    });
  const get = async (path: string, role?: string) => {
    const context = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: role ? { cookie: `authjs.session-token=${await session(role)}` } : {},
    });
    const response = await context.get(path, { maxRedirects: 0 });
    return { status: response.status(), body: await response.text() };
  };
  const detail = `/admin/retreats/${date.id}`;
  const paths = ["", "/retreats", "/retreats/formats", "/retreats/venues", "/retreats/experiences"]
    .map((path) => `/admin${path}`)
    .concat("/admin/retreats/new", detail);
  for (const path of paths)
    for (const role of [undefined, "student"]) {
      const { body } = await get(path, role);
      expect(body, path).not.toContain("initialData");
      expect(body, path).not.toContain(booking.purchaserEmail);
      expect(body, path).not.toMatch(/revenuePence|contentfulVenueId/);
    }
  // The same page does carry the booking for staff, so the checks above mean something.
  expect((await get(detail, "owner_admin")).body).toContain(booking.purchaserEmail);
  await db.user.delete({ where: { id: user.id } });
});
