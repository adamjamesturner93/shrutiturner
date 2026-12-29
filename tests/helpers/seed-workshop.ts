import { retreats } from "../../src/data/retreat-data";
import { parseRetreatExperienceContent } from "../../src/lib/retreats/experience-schema";
import { db } from "./db";

// Gives The Middle Ground a published page and a date that never passes, so browser tests need
// neither Contentful nor a real event. Runs whenever the test database is rebuilt.
const workshop = retreats.find((item) => item.slug === "the-middle-ground")!;
const { slug, title, shortDescription, fullDescription, durationLabel, audienceDescription } =
  workshop;
const content = parseRetreatExperienceContent({
  title,
  shortDescription,
  fullDescription,
  durationLabel,
  audienceDescription,
  included: workshop.included,
  scheduleMarkdown: workshop.schedule[0].activities.map((item) => `- ${item}`).join("\n"),
});
const format = await db.retreatFormatPreset.create({
  data: {
    name: "Online workshop",
    eventKind: "online_workshop",
    starterContentJson: { title: "Workshop" },
    operationalDefaultsJson: { capacity: 30, pricePence: 3500, paymentPolicy: "full_payment" },
  },
});
const experience = await db.retreatExperience.create({
  data: {
    formatPresetId: format.id,
    slug,
    title,
    eventKind: "online_workshop",
    draftContentJson: content,
    publishedContentJson: content,
    publishedAt: new Date(),
    publishedRevision: 1,
  },
});
await db.retreatDate.create({
  data: {
    externalDateId: `${slug}-2099-06-07`,
    retreatSlug: slug,
    retreatTitleSnapshot: title,
    retreatLocationSnapshot: "Online",
    retreatType: "online",
    eventKind: "online_workshop",
    experienceId: experience.id,
    startsAt: new Date("2099-06-07T09:30:00+01:00"),
    endsAt: new Date("2099-06-07T12:00:00+01:00"),
    capacity: 30,
    status: "open",
    pricePence: 3500,
    depositAmountPence: 3500,
    payInFullDiscountEnabled: false,
    depositRules: { create: { depositType: "full_payment" } },
    roomOptions: {
      create: {
        externalRoomOptionId: "live-workshop-ticket",
        label: "Live Workshop Ticket",
        roomType: "virtual",
        bookingUnit: "online_live_place",
        capacity: 30,
        availableSpots: 30,
        pricePence: 3500,
        ratePlans: { create: { guestCount: 1, totalPricePence: 3500 } },
      },
    },
  },
});
await db.$disconnect();
