// Creates, or removes, one test online workshop with made-up attendees in the staging database.
//   tsx scripts/staging-test-workshop.ts create --email=you@example.com
//   tsx scripts/staging-test-workshop.ts remove
// It takes no payment and sends no email. The host and two guests use variations of your address,
// such as you+videohost@example.com, so you receive their sign-in codes.
import { existsSync, readFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@prisma/client";

const MARKER = "staging-video-test";
const FAKE_ATTENDEES = 30;
const HOUR = 60 * 60_000;

function databaseUrl(file: string) {
  if (!existsSync(file)) return null;
  const values = new Map(
    readFileSync(file, "utf8")
      .split(/\r?\n/)
      .flatMap((line): Array<[string, string]> => {
        const match = line.match(/^\s*(\w+)\s*=\s*(.*?)\s*$/);
        return match ? [[match[1], match[2].replace(/^['"]|['"]$/g, "")]] : [];
      })
  );
  return values.get("DIRECT_URL") || values.get("DATABASE_URL") || null;
}

const connectionString = databaseUrl(".env.staging");
if (!connectionString) throw new Error("Missing DIRECT_URL or DATABASE_URL in .env.staging.");
const production = databaseUrl(".env.prod");
if (production && new URL(production).hostname === new URL(connectionString).hostname)
  throw new Error("Refusing to run: .env.staging points at the production database.");

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

/** Deletes only what this script created: its workshop, and accounts carrying its marker. */
async function remove(tx: Prisma.TransactionClient) {
  const event = { externalDateId: { startsWith: MARKER } };
  const bookings = await tx.retreatBooking.deleteMany({ where: { retreatDate: event } });
  const events = await tx.retreatDate.deleteMany({ where: event });
  const users = await tx.user.deleteMany({ where: { adminNotes: MARKER } });
  return { events: events.count, bookings: bookings.count, users: users.count };
}

async function create(tx: Prisma.TransactionClient, email: string) {
  const [mailbox, domain] = email.toLowerCase().split("@");
  if (!mailbox || !domain) throw new Error("Use --email=you@example.com.");

  // Borrow a published workshop's page, because the admin screens need one.
  const template = await tx.retreatDate.findFirstOrThrow({
    where: {
      retreatType: "online",
      eventKind: "online_workshop",
      experienceId: { not: null },
      externalDateId: { not: { startsWith: MARKER } },
    },
    orderBy: { startsAt: "desc" },
  });
  const now = new Date();
  const startsAt = new Date(Math.ceil((now.getTime() + 20 * HOUR) / HOUR) * HOUR);
  const endsAt = new Date(startsAt.getTime() + 3 * HOUR);
  const people = [
    { first: "Gina", last: "Guest (cleared)", email: `${mailbox}+videoguest1@${domain}` },
    { first: "Nadia", last: "Guest (new)", email: `${mailbox}+videoguest2@${domain}`, fresh: true },
    ...Array.from({ length: FAKE_ATTENDEES }, (_, index) => ({
      first: ["Priya", "Tom", "Grace", "Sam", "Leila", "Marcus", "Ellie", "Jon", "Aisha", "Nina"][
        index % 10
      ],
      last: `Test ${index + 1}`,
      email: `${MARKER}.${index + 1}@shrutiturner.preview.invalid`,
    })),
  ];

  const host = await tx.user.create({
    data: {
      email: `${mailbox}+videohost@${domain}`,
      firstName: "Harper",
      lastName: "Host",
      name: "Harper Host",
      emailVerified: now,
      isOnboarded: true,
      adminNotes: MARKER,
    },
  });
  const event = await tx.retreatDate.create({
    data: {
      externalDateId: `${MARKER}-${startsAt.toISOString().slice(0, 10)}`,
      retreatSlug: template.retreatSlug,
      experienceId: template.experienceId,
      eventKind: template.eventKind,
      retreatType: "online",
      retreatTitleSnapshot: "TEST: online workshop (made-up attendees)",
      retreatLocationSnapshot: template.retreatLocationSnapshot,
      startsAt,
      endsAt,
      capacity: 40,
      // Closed to new bookings, which also keeps it off the public site.
      status: "closed",
      pricePence: 3500,
      depositAmountPence: 3500,
      payInFullDiscountEnabled: false,
      accommodationConfiguredAt: now,
      instructorAssignments: { create: { userId: host.id } },
      depositRules: { create: { depositType: "full_payment" } },
      roomOptions: {
        create: {
          externalRoomOptionId: "standard",
          label: "Workshop place",
          roomType: "virtual",
          bookingUnit: "online_live_place",
          guestCountPerUnit: 1,
          allowedGuestCountsJson: [1],
          capacity: 40,
          availableSpots: 40 - people.length,
          pricePence: 3500,
          ratePlans: { create: { guestCount: 1, totalPricePence: 3500 } },
        },
      },
    },
    include: { roomOptions: true },
  });

  const users = await tx.user.createManyAndReturn({
    data: people.map((person) => ({
      email: person.email,
      firstName: person.first,
      lastName: person.last,
      name: `${person.first} ${person.last}`,
      dob: "fresh" in person ? null : new Date("1990-01-01"),
      emailVerified: now,
      isOnboarded: !("fresh" in person),
      adminNotes: MARKER,
    })),
    select: { id: true, email: true },
  });
  const userIds = new Map(users.map((user) => [user.email, user.id]));

  // Mostly cleared, with some health checks left for an admin to review.
  const checked = people.flatMap((person, index) =>
    "fresh" in person
      ? []
      : [
          {
            userId: userIds.get(person.email)!,
            status:
              index < 22
                ? ("cleared" as const)
                : index < 28
                  ? ("ready" as const)
                  : ("pending_review" as const),
          },
        ]
  );
  await tx.healthProfile.createMany({
    data: checked.map(({ userId, status }) => ({
      userId,
      declarationStatus:
        status === "pending_review" ? ("context_declared" as const) : ("none_declared" as const),
      additionalNotes: status === "pending_review" ? "Made-up note for testing" : "",
      lastConfirmedAt: now,
      lastUpdatedAt: now,
    })),
  });
  await tx.offeringClearance.createMany({
    data: checked.map(({ userId, status }) => ({
      userId,
      status,
      offeringKey: `event:${event.id}`,
      healthRevision: now.toISOString(),
      confirmedAt: now,
      reviewedAt: status === "cleared" ? now : null,
    })),
  });

  const bookings = await tx.retreatBooking.createManyAndReturn({
    data: people.map((person) => ({
      retreatDateId: event.id,
      roomOptionId: event.roomOptions[0].id,
      purchaserUserId: userIds.get(person.email)!,
      attendeeUserId: userIds.get(person.email)!,
      purchaserFirstName: person.first,
      purchaserLastName: person.last,
      purchaserEmail: person.email,
      attendeeFirstName: person.first,
      attendeeLastName: person.last,
      attendeeEmail: person.email,
      phone: "07000000000",
      emergencyContactName: "Test Contact",
      emergencyContactPhone: "07000000001",
      totalPricePence: 3500,
      depositAmountPence: 3500,
      balanceAmountPence: 0,
      depositPaidPence: 3500,
      paymentStatus: "paid_in_full" as const,
      bookingStatus: "paid_in_full" as const,
      depositPaidAt: now,
      // Marked as already sent, so no reminder can go to a made-up address.
      liveReminder24hSentAt: now,
      liveReminder1hSentAt: now,
    })),
    select: { id: true, attendeeEmail: true, attendeeUserId: true },
  });
  const names = new Map(people.map((person) => [person.email, person]));
  await tx.retreatAttendee.createMany({
    data: bookings.map((booking) => {
      const person = names.get(booking.attendeeEmail)!;
      return {
        bookingId: booking.id,
        userId: booking.attendeeUserId,
        email: booking.attendeeEmail,
        firstName: person.first,
        lastName: person.last,
        displayName: `${person.first} ${person.last}`,
        isPrimary: true,
        isPurchaser: true,
        status: "claimed" as const,
        claimedAt: now,
      };
    }),
  });
  await tx.retreatOnlineAccessEntitlement.createMany({
    data: bookings.map((booking) => ({
      bookingId: booking.id,
      retreatDateId: event.id,
      userId: booking.attendeeUserId,
      attendeeEmail: booking.attendeeEmail,
      accessType: "live_only" as const,
      liveAccessEnabled: true,
      // Open straight away, so you can test before the advertised start.
      liveAccessStartsAt: now,
      liveAccessEndsAt: new Date(endsAt.getTime() + HOUR),
    })),
  });

  const booking = (index: number) =>
    bookings.find(({ attendeeEmail }) => attendeeEmail === people[index].email)!.id;
  return {
    startsAt: startsAt.toISOString(),
    bookings: bookings.length,
    admin: `/admin/retreats/${event.id}`,
    host: `/dashboard/retreats/host/${event.id}`,
    guest1: `/dashboard/retreats/${booking(0)}/live`,
    guest2: `/dashboard/retreats/${booking(1)}/live`,
  };
}

const action = process.argv[2];
const email = process.argv.find((value) => value.startsWith("--email="))?.slice(8) || "";
try {
  if (action !== "create" && action !== "remove") throw new Error("Use: create | remove");
  const result = await db.$transaction(
    async (tx) => {
      const removed = await remove(tx);
      return action === "remove" ? removed : { replaced: removed, ...(await create(tx, email)) };
    },
    { timeout: 60_000 }
  );
  console.log(result);
} finally {
  await db.$disconnect();
}
