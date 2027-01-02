import { PrismaClient, type Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { readFileSync } from "node:fs";
import { stirlingDateId } from "../../../src/lib/retreats/stirling";

export const stirlingSlug = "a-weekend-to-unwind-move-rest";
export const connectionSlug = "the-nature-of-connection";
export const lastPairSlug = (project: string) => `connection-last-places-${project}`;

export function scratchDb() {
  const url = new URL(process.env.DATABASE_URL || "http://missing");
  if (!["127.0.0.1", "localhost"].includes(url.hostname) || !url.pathname.endsWith("_test"))
    throw new Error(
      "These journeys write bookings. Use a local database whose name ends in _test."
    );
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url.href }) });
}
const fixture = (name: string) =>
  JSON.parse(readFileSync(`scripts/fixtures/${name}.json`, "utf8")) as Record<string, unknown>;

export default async function seed() {
  const db = scratchDb();
  const slugs = [stirlingSlug, connectionSlug, lastPairSlug("desktop"), lastPairSlug("mobile")];
  await db.giftPurchase.deleteMany({ where: { productSlug: { in: slugs } } });
  await db.retreatBooking.deleteMany({ where: { retreatDate: { retreatSlug: { in: slugs } } } });
  await db.retreatDate.deleteMany({ where: { retreatSlug: { in: slugs } } });
  await db.retreatExperience.deleteMany({ where: { slug: { in: slugs } } });
  await db.user.deleteMany({ where: { email: { endsWith: "@events.example.test" } } });

  const experience = (slug: string, title: string, eventKind: string, content: object) => {
    const json = { schemaVersion: 1, ...content, title } as Prisma.InputJsonObject;
    return db.retreatExperience.create({
      data: {
        slug,
        title,
        eventKind: eventKind as Prisma.RetreatExperienceCreateInput["eventKind"],
        draftContentJson: json,
        publishedContentJson: json,
        publishedAt: new Date(),
        publishedRevision: 1,
      },
    });
  };

  // Stored dates deliberately disagree with the published deadline: new bookings must ignore them.
  const conflicting = new Date("2027-04-16T14:00:00Z");
  const { gallery, included, scheduleMarkdown, image } = fixture("powis-review-content");
  const title = "A Weekend to Unwind, Move & Rest with Shruti";
  const retreat = await experience(stirlingSlug, title, "residential_retreat", {
    ...{ gallery, included, scheduleMarkdown, image },
    shortDescription: "Two nights in the Scottish countryside.",
    durationLabel: "Two nights",
    ...fixture("stirling-2027-copy"),
    // Unlike the visible title and summary, so tests can tell which of them search engines get.
    seoTitle: "Yoga & Walking Weekend near Stirling | Shruti Turner",
    seoDescription: "Two nights of yoga, walking and good food near Stirling in June 2027.",
    whatToBring: ["Warm layers", "A book"],
    suitableFor: ["You'd love a change of scenery.", "You'd like someone else to organise things"],
  });
  const weekend = await db.retreatDate.create({
    data: {
      externalDateId: stirlingDateId,
      retreatSlug: stirlingSlug,
      retreatTitleSnapshot: title,
      retreatLocationSnapshot: "Powis House, Stirling",
      eventKind: "residential_retreat",
      retreatType: "in_person",
      experienceId: retreat.id,
      startsAt: new Date("2027-06-11T14:00:00Z"),
      endsAt: new Date("2027-06-13T10:00:00Z"),
      capacity: 40,
      pricePence: 55000,
      depositAmountPence: 13750,
      balanceDueAt: conflicting,
      status: "open",
      accommodationConfiguredAt: new Date(),
      depositRules: {
        create: {
          depositType: "percentage",
          depositPercentageBasisPoints: 2500,
          balanceDueDaysBeforeStart: 56,
          balanceDueAt: conflicting,
        },
      },
    },
  });
  const venue = await db.retreatVenueProfile.upsert({
    where: { venueSlug: "powis-house-test" },
    create: { venueSlug: "powis-house-test", name: "Powis House", contentfulVenueId: "test-venue" },
    update: {},
  });
  await db.retreatDate.update({ where: { id: weekend.id }, data: { venueProfileId: venue.id } });
  const group = await db.retreatVenueRoomGroup.upsert({
    where: { id: "events-test-group" },
    create: {
      id: "events-test-group",
      venueProfileId: venue.id,
      name: "King or Twin (Private Bathroom)",
      quantity: 20,
      capacityPerRoom: 2,
      bedSetup: "convertible_double_twin",
      bathroomType: "private",
      allowShared: false,
      privateGuestCountsJson: [1, 2],
    },
    update: {},
  });
  const pool = await db.retreatInventoryPool.create({
    data: {
      retreatDateId: weekend.id,
      inventoryType: "bed_space",
      name: "Rooms",
      totalQuantity: 40,
    },
  });
  const room = await db.retreatRoomOption.create({
    data: {
      retreatDateId: weekend.id,
      externalRoomOptionId: "convertible-private",
      venueRoomGroupId: group.id,
      inventoryPoolId: pool.id,
      label: "King or Twin (Private Bathroom) — Private room",
      roomType: "private",
      bookingUnit: "whole_room",
      inventoryUnitsPerBooking: 2,
      guestsIncluded: 1,
      allowedGuestCountsJson: [1, 2],
      capacity: 20,
      availableSpots: 20,
      roomCount: 20,
      pricePence: 55000,
      ratePlans: {
        create: [
          { guestCount: 1, totalPricePence: 55000 },
          { guestCount: 2, totalPricePence: 90000 },
        ],
      },
    },
  });
  await db.retreatRoomUnit.createMany({
    data: Array.from({ length: 20 }, (_, index) => ({
      retreatDateId: weekend.id,
      roomOptionId: room.id,
      inventoryPoolId: pool.id,
      label: `Room ${index + 1}`,
      capacityUnits: 2,
    })),
  });

  // One bed in a shared twin room, bookable by one person only.
  const sharedPool = await db.retreatInventoryPool.create({
    data: {
      retreatDateId: weekend.id,
      inventoryType: "bed_space",
      name: "Shared beds",
      totalQuantity: 4,
    },
  });
  const sharedGroup = await db.retreatVenueRoomGroup.upsert({
    where: { id: "events-test-shared-group" },
    create: {
      id: "events-test-shared-group",
      venueProfileId: venue.id,
      name: "Twin (Shared Bathroom)",
      quantity: 2,
      capacityPerRoom: 2,
      bedSetup: "fixed_twin",
      bathroomType: "shared",
      allowShared: true,
    },
    update: {},
  });
  const shared = await db.retreatRoomOption.create({
    data: {
      retreatDateId: weekend.id,
      venueRoomGroupId: sharedGroup.id,
      externalRoomOptionId: "shared-twin",
      inventoryPoolId: sharedPool.id,
      label: "Twin (Shared Bathroom) — Shared room",
      roomType: "shared_twin",
      bookingUnit: "bed_space",
      guestsIncluded: 1,
      allowedGuestCountsJson: [1],
      capacity: 4,
      availableSpots: 4,
      roomCount: 2,
      pricePence: 42500,
      ratePlans: { create: { guestCount: 1, totalPricePence: 42500 } },
    },
  });
  await db.retreatRoomUnit.createMany({
    data: [1, 2].map((index) => ({
      retreatDateId: weekend.id,
      roomOptionId: shared.id,
      inventoryPoolId: sharedPool.id,
      label: `Shared room ${index}`,
      capacityUnits: 2,
    })),
  });

  await db.retreatAddon.create({
    data: {
      retreatDateId: weekend.id,
      name: "1:1 Movement Session with Shruti",
      description: "Time to ask your own questions.",
      pricePence: 6000,
    },
  });

  const workshops = [
    [connectionSlug, "The Nature of Connection", 60],
    [lastPairSlug("desktop"), "Connection: last places (desktop)", 2],
    [lastPairSlug("mobile"), "Connection: last places (mobile)", 2],
  ] as const;
  for (const [slug, name, places] of workshops) {
    const workshop = await experience(slug, name, "online_workshop", {
      durationLabel: "Three hours",
      included: ["Three-hour live online workshop", "Accessible Yang yoga practice"],
      ...fixture("nature-of-connection-2027-copy"),
    });
    const date = await db.retreatDate.create({
      data: {
        externalDateId: `${slug}-2027-02-14`,
        retreatSlug: slug,
        retreatTitleSnapshot: name,
        retreatLocationSnapshot: "Online (live through this website)",
        eventKind: "online_workshop",
        retreatType: "online",
        isRecorded: false,
        experienceId: workshop.id,
        startsAt: new Date("2027-02-14T09:30:00Z"),
        endsAt: new Date("2027-02-14T12:30:00Z"),
        capacity: places,
        pricePence: 3500,
        depositAmountPence: 3500,
        status: "open",
        accommodationConfiguredAt: new Date(),
        depositRules: { create: { depositType: "full_payment" } },
      },
    });
    const live = await db.retreatInventoryPool.create({
      data: {
        retreatDateId: date.id,
        inventoryType: "online_live_place",
        name: "Workshop places",
        totalQuantity: places,
      },
    });
    await db.retreatRoomOption.create({
      data: {
        retreatDateId: date.id,
        externalRoomOptionId: "standard",
        inventoryPoolId: live.id,
        label: "Workshop place",
        roomType: "virtual",
        bookingUnit: "online_live_place",
        guestCountPerUnit: 1,
        capacity: places,
        availableSpots: places,
        pricePence: 3500,
        allowedGuestCountsJson: [1, 2],
        ratePlans: {
          create: [
            { guestCount: 1, totalPricePence: 3500 },
            { guestCount: 2, totalPricePence: 5000 },
          ],
        },
      },
    });
  }
  await db.$disconnect();
}
