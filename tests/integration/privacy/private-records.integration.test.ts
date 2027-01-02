import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

const session = vi.hoisted(() => ({ user: null as null | { id: string; role: string } }));
vi.mock("@/lib/auth", () => ({ auth: async () => (session.user ? { user: session.user } : null) }));

import { GET as overview } from "@/app/api/admin/private-records/route";
import { POST as search } from "@/app/api/admin/private-records/search/route";
import { POST as open } from "@/app/api/admin/private-records/people/[id]/open/route";
import { POST as decide } from "@/app/api/admin/private-records/people/[id]/decision/route";
import { POST as addHold } from "@/app/api/admin/private-records/holds/route";
import { POST as changeHold } from "@/app/api/admin/private-records/holds/[id]/route";
import { POST as deleteMyAccount } from "@/app/api/me/privacy/delete/route";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { processHealthDataRetention } from "@/lib/health/retention-service";
import { buildUserExportData, executePrivacyDeletion } from "@/lib/privacy/service";

if (!["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL || "").hostname))
  throw new Error("Private record tests require local Postgres.");

const PREFIX = "private-records-test-";
const newEmail = () => `${PREFIX}${randomUUID()}@example.test`;
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const mine = { startsWith: PREFIX };
const originalKeeper = env.PRIVATE_RECORDS_EMAIL;

const addUser = (data: Partial<Prisma.UserCreateInput> = {}) =>
  db.user.create({ data: { email: newEmail(), emailVerified: new Date(), ...data } });

const addPerson = (data: Partial<Prisma.ParticipationPersonUncheckedCreateInput> = {}) =>
  db.participationPerson.create({
    data: {
      email: newEmail(),
      firstName: "Robin",
      lastName: "Vale",
      nameKey: "robin vale",
      records: {
        create: {
          type: "booking_health",
          sourceKey: `${PREFIX}${randomUUID()}`,
          occurredAt: new Date("2026-02-01"),
          dataJson: { medicalConditions: "Private answer" },
        },
      },
      ...data,
    },
  });

type Handler = (request: Request, context?: unknown) => Promise<Response>;
async function call(handler: Handler, body?: unknown, id = "") {
  const response = await handler(
    new Request("http://localhost/api/test", {
      method: body === undefined ? "GET" : "POST",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve({ id }) }
  );
  return { status: response.status, body: await response.json() };
}

async function cleanup() {
  const users = await db.user.findMany({
    where: { OR: [{ email: mine }, { adminNotes: PREFIX }] },
    select: { id: true },
  });
  const ids = users.map(({ id }) => id);
  await db.adminActionLog.deleteMany({ where: { actorUserId: { in: ids } } });
  await db.privacyRequest.deleteMany({
    where: { OR: [{ userId: { in: ids } }, { actorUserId: { in: ids } }] },
  });
  await db.legalHold.deleteMany({ where: { email: mine } });
  await db.participationPerson.deleteMany({ where: { email: mine } });
  await db.coachingApplication.deleteMany({ where: { applicantEmail: mine } });
  await db.retreatBooking.deleteMany({ where: { purchaserEmail: mine } });
  await db.retreatDate.deleteMany({ where: { retreatSlug: mine } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
}

let keeper: { id: string; email: string };
beforeEach(async () => {
  await cleanup();
  keeper = await addUser({ role: "owner_admin" });
  env.PRIVATE_RECORDS_EMAIL = keeper.email.toUpperCase();
  session.user = { id: keeper.id, role: "owner_admin" };
});
afterAll(async () => {
  env.PRIVATE_RECORDS_EMAIL = originalKeeper;
  await cleanup();
});

describe("who can open private records", () => {
  it("refuses everyone but Shruti's own login, on every route", async () => {
    const person = await addPerson();
    const hold = { email: person.email, reason: "A claim", tellPerson: true, reviewOn: inDays(9) };
    const access = { purpose: "claim", note: "A new claim" };
    const everyRoute = () =>
      Promise.all([
        call(overview),
        call(search, { query: "robin" }),
        call(open, access, person.id),
        call(decide, {}, person.id),
        call(addHold, hold),
        call(changeHold, { action: "review", reviewOn: inDays(9) }, "any"),
      ]);

    const otherOwner = await addUser({ role: "owner_admin" });
    const staff = await addUser({ role: "admin" });
    const member = await addUser({ role: "student" });
    for (const user of [otherOwner, staff, member]) {
      session.user = { id: user.id, role: user.role };
      for (const { status, body } of await everyRoute()) {
        expect(status).toBe(403);
        expect(JSON.stringify(body)).not.toMatch(/Robin|Private answer/);
      }
    }
    session.user = null;
    for (const { status } of await everyRoute()) expect(status).toBe(401);
    expect(await db.adminActionLog.count({ where: { targetId: person.id } })).toBe(0);
    expect(await db.legalHold.count({ where: { email: person.email } })).toBe(0);
  });

  it("goes by the account as it is now, not as it was when they logged in", async () => {
    await db.user.update({ where: { id: keeper.id }, data: { role: "admin" } });
    expect((await call(overview)).status).toBe(403);
    await db.user.update({
      where: { id: keeper.id },
      data: { role: "owner_admin", deletedAt: new Date(), adminNotes: PREFIX },
    });
    expect((await call(overview)).status).toBe(403);
  });
});

describe("opening a record", () => {
  it("shows only names when searching, and logs every opening with its reason", async () => {
    const person = await addPerson();
    const found = await call(search, { query: "  ROBIN   vale " });
    expect(found.body.data.people).toContainEqual({
      id: person.id,
      name: "Robin Vale",
      email: person.email,
      hasAccount: false,
    });
    expect(JSON.stringify(found.body)).not.toContain("Private answer");

    for (let times = 0; times < 2; times += 1) {
      const opened = await call(open, { purpose: "claim", note: "A new claim" }, person.id);
      expect(JSON.stringify(opened.body)).toContain("Private answer");
    }
    const log = await db.adminActionLog.findMany({ where: { targetId: person.id } });
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({
      actorUserId: keeper.id,
      actionType: "private_record_opened",
      reason: "A claim: A new claim",
    });
  });

  it("stays closed without a reason", async () => {
    const person = await addPerson();
    for (const access of [{}, { purpose: "claim", note: "  " }, { note: "A new claim" }]) {
      const { status, body } = await call(open, access, person.id);
      expect(status).toBe(400);
      expect(JSON.stringify(body)).not.toContain("Private answer");
    }
    expect(await db.adminActionLog.count({ where: { targetId: person.id } })).toBe(0);
  });
});

describe("deciding who someone is", () => {
  it("joins two records only on Shruti's say-so, and can undo it", async () => {
    const first = await addPerson();
    const second = await addPerson({
      email: first.email,
      firstName: "Rob",
      nameKey: "rob vale",
      needsReview: true,
    });
    const before = await call(overview);
    expect(
      before.body.data.uncertain.find(({ id }: { id: string }) => id === second.id).couldBe
    ).toMatchObject([{ id: first.id }]);

    expect((await call(decide, { sameAsId: first.id }, second.id)).status).toBe(200);
    const access = { purpose: "request", note: "Asked by email" };
    const together = await call(open, access, first.id);
    expect(together.body.data.records).toHaveLength(2);
    expect(together.body.data.joined).toMatchObject([{ id: second.id }]);
    // Searching for either name leads to the one record.
    const found = await call(search, { query: first.email });
    expect(found.body.data.people.map(({ id }: { id: string }) => id)).toEqual([first.id]);

    await call(decide, {}, second.id);
    expect((await call(open, access, first.id)).body.data.records).toHaveLength(1);
  });

  it("won't join people with different email addresses", async () => {
    const [first, second] = [await addPerson(), await addPerson()];
    expect((await call(decide, { sameAsId: first.id }, second.id)).status).toBe(400);
    expect((await call(decide, { sameAsId: second.id }, second.id)).status).toBe(400);
  });
});

describe("legal holds", () => {
  const hold = { reason: "Solicitor's letter", tellPerson: true, reviewOn: inDays(30) };

  it("stops an account being deleted until it is lifted, even after the review date", async () => {
    const person = await addUser({ firstName: "Robin" });
    const added = await call(addHold, { ...hold, email: person.email.toUpperCase() });
    expect(added.status).toBe(201);
    const { id } = added.body.data;
    await db.legalHold.update({ where: { id }, data: { reviewOn: new Date("2020-01-01") } });

    session.user = { id: person.id, role: "student" };
    const refused = await call(deleteMyAccount, {});
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toMatch(/paused.*legal reason/);
    expect((await db.user.findUniqueOrThrow({ where: { id: person.id } })).deletedAt).toBeNull();

    session.user = { id: keeper.id, role: "owner_admin" };
    const lift = { action: "lift", reason: "Claim settled" };
    expect((await call(changeHold, lift, id)).status).toBe(200);
    expect((await call(changeHold, lift, id)).status).toBe(404);
    await executePrivacyDeletion(keeper.id, person.id);
    const deleted = await db.user.update({
      where: { id: person.id },
      data: { adminNotes: PREFIX },
    });
    expect(deleted.deletedAt).not.toBeNull();
  });

  it("gives nothing away when they mustn't be told", async () => {
    const person = await addUser();
    await call(addHold, { ...hold, email: person.email, tellPerson: false });
    session.user = { id: person.id, role: "student" };
    const refused = await call(deleteMyAccount, {});
    expect(refused.body.error.message).not.toMatch(/legal|hold/i);
    const download = JSON.stringify(await buildUserExportData(person.id));
    expect(download).not.toMatch(/legal hold|Solicitor/i);
  });

  it("keeps the reason out of the audit log", async () => {
    const person = await addUser();
    await call(addHold, { ...hold, email: person.email });
    const log = await db.adminActionLog.findMany({ where: { actorUserId: keeper.id } });
    expect(log).toMatchObject([{ actionType: "legal_hold_added", reason: null }]);
  });

  it("checks the spelling when nobody has that address", async () => {
    const email = newEmail();
    const refused = await call(addHold, { ...hold, email });
    expect(refused).toMatchObject({
      status: 400,
      body: { error: { details: { unknownEmail: true } } },
    });
    expect((await call(addHold, { ...hold, email, confirmUnknown: true })).status).toBe(201);
  });

  it("needs a review date in the next 12 months", async () => {
    const { email } = await addUser();
    for (const reviewOn of [inDays(-1), inDays(400), "soon"])
      expect((await call(addHold, { ...hold, email, reviewOn })).status).toBe(400);
  });

  it("keeps booking and enquiry details for someone without an account", async () => {
    const old = new Date("2025-01-01");
    const slug = `${PREFIX}${randomUUID()}`;
    const date = await db.retreatDate.create({
      data: {
        externalDateId: slug,
        retreatSlug: slug,
        retreatTitleSnapshot: "Old weekend",
        retreatLocationSnapshot: "Stirling",
        startsAt: old,
        endsAt: old,
        capacity: 10,
        pricePence: 10000,
        depositAmountPence: 10000,
        status: "open",
        eventKind: "residential_retreat",
      },
    });
    const [held, other] = await Promise.all(
      [newEmail(), newEmail()].map(async (email) => {
        const booking = await db.retreatBooking.create({
          data: {
            retreatDateId: date.id,
            purchaserFirstName: "Robin",
            purchaserLastName: "Vale",
            purchaserEmail: email,
            attendeeFirstName: "Robin",
            attendeeLastName: "Vale",
            attendeeEmail: email,
            phone: "07000 000000",
            emergencyContactName: "Contact",
            emergencyContactPhone: "07111 111111",
            medicalConditions: "Kept answer",
            attendeeCount: 1,
            totalPricePence: 10000,
            depositAmountPence: 10000,
            balanceAmountPence: 0,
            bookingStatus: "paid_in_full",
          },
        });
        const enquiry = await db.coachingApplication.create({
          data: {
            applicantName: "Robin Vale",
            applicantFirstName: "Robin",
            applicantLastName: "Vale",
            applicantEmail: email,
            tier: "unsure",
            status: "declined",
            answersJson: {},
            adminNotes: "Kept note",
            updatedAt: old,
          },
        });
        return { email, booking, enquiry };
      })
    );
    expect((await call(addHold, { ...hold, email: held.email })).status).toBe(201);
    await processHealthDataRetention(new Date("2026-05-01"));

    const look = async ({ booking, enquiry }: typeof held) => [
      (await db.retreatBooking.findUniqueOrThrow({ where: { id: booking.id } })).medicalConditions,
      (await db.coachingApplication.findUniqueOrThrow({ where: { id: enquiry.id } })).adminNotes,
    ];
    expect(await look(held)).toEqual(["Kept answer", "Kept note"]);
    expect(await look(other)).toEqual([null, null]);
  });
});
