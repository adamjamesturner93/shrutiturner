import "server-only";
import { z } from "zod";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { resizeSessionRoom, updateSessionRoomTimes } from "@/lib/daily/service";
import { db } from "@/lib/db";
import { getCapacityLimit, getRoomSize } from "@/lib/retreats/educational-settings";
import { listEventMessages, listEventRecipients } from "@/lib/retreats/event-messages";
import { retreatRoomExpiresAt } from "@/lib/retreats/live-window";
import { formatEventDates, getEventNoun } from "@/lib/retreats/presentation";
import { getRetreatEventCapabilities } from "@/lib/retreats/event-capabilities";
import { countReservedGuests, lockRetreatDate } from "@/lib/retreats/service";
import { stirlingTerms } from "@/lib/retreats/stirling";

const DAY_MS = 86400000;
const onSale = ["open", "sold_out", "closed"];
/** Card payments below this are refused by Stripe. */
const MINIMUM_PRICE_PENCE = 30;

const salesSchema = z.object({
  capacity: z.number().int().min(1).optional(),
  prices: z
    .array(z.object({ id: z.string().min(1), pricePence: z.number().int().min(0) }))
    .optional(),
  bookingClosesAt: z.iso.datetime().nullable().optional(),
});

/** Places are typed in for ticketed events. Retreats count rooms, and educational workshops have their own panel. */
const canEditPlaces = (event: {
  eventKind: Parameters<typeof getRetreatEventCapabilities>[0];
  retreatType: string;
  educationalFeatures: boolean;
}) =>
  !event.educationalFeatures &&
  getRetreatEventCapabilities(event.eventKind, event.retreatType).admission === "ticket";

export async function getEventManagement(retreatDateId: string) {
  const event = await db.retreatDate.findUnique({ where: { id: retreatDateId } });
  if (!event) throw new Error("NOT_FOUND");
  const [bookedPlaces, messages] = await Promise.all([
    db.$transaction((tx) => countReservedGuests(tx, event.id)),
    listEventMessages(event.id),
  ]);
  return {
    bookedPlaces,
    canEditPlaces: canEditPlaces(event),
    placesLimit: getCapacityLimit(event, 0),
    bookingClosesAt: event.bookingClosesAt?.toISOString() || null,
    hasStarted: event.startsAt <= new Date(),
    ...messages,
  };
}
export type EventManagementDto = Awaited<ReturnType<typeof getEventManagement>>;

/** Changes what new bookings are offered. Everyone who has already booked keeps their price. */
export async function updateEventSales(input: {
  retreatDateId: string;
  actorUserId: string;
  changes: unknown;
}) {
  const changes = salesSchema.parse(input.changes);
  const before = await db.$transaction(
    async (tx) => {
      await lockRetreatDate(tx, input.retreatDateId);
      const event = await tx.retreatDate.findUnique({
        where: { id: input.retreatDateId },
        include: {
          roomOptions: { include: { ratePlans: true } },
          depositRules: { where: { active: true }, orderBy: { createdAt: "desc" }, take: 1 },
        },
      });
      if (!event) throw new Error("NOT_FOUND");
      if (!onSale.includes(event.status) || event.startsAt <= new Date())
        throw new Error("EVENT_NOT_EDITABLE");
      const capacity = changes.capacity ?? event.capacity;

      if (capacity !== event.capacity) {
        if (!canEditPlaces(event)) throw new Error("PLACES_NOT_EDITABLE");
        if (capacity > getCapacityLimit(event, 0)) throw new Error("CAPACITY_ABOVE_LIMIT");
        if (capacity < (await countReservedGuests(tx, event.id)))
          throw new Error("CAPACITY_BELOW_BOOKINGS");
        for (const option of event.roomOptions) {
          // A ticket type sold in smaller numbers than the whole event keeps its own limit.
          const places =
            option.capacity === event.capacity ? capacity : Math.min(option.capacity, capacity);
          await tx.retreatRoomOption.update({
            where: { id: option.id },
            data: { capacity: places, availableSpots: places },
          });
          if (option.inventoryPoolId)
            await tx.retreatInventoryPool.updateMany({
              where: { id: option.inventoryPoolId, totalQuantity: event.capacity },
              data: { totalQuantity: capacity },
            });
        }
      }

      let pricing = {};
      if (changes.prices?.length) {
        const rates = event.roomOptions.flatMap((option) => option.ratePlans);
        const submitted = new Map(changes.prices.map((rate) => [rate.id, rate.pricePence]));
        if ([...submitted.keys()].some((id) => !rates.some((rate) => rate.id === id)))
          throw new Error("INVALID_PRICE");
        const priceOf = (rate: (typeof rates)[number]) =>
          submitted.get(rate.id) ?? rate.totalPricePence;
        for (const rate of rates) {
          const pricePence = priceOf(rate);
          if (pricePence === rate.totalPricePence) continue;
          if (pricePence < MINIMUM_PRICE_PENCE) throw new Error("INVALID_PRICE");
          if (rate.earlyBirdPricePence !== null && rate.earlyBirdPricePence >= pricePence)
            throw new Error("EARLY_BIRD_ABOVE_PRICE");
          await tx.retreatRatePlan.update({
            where: { id: rate.id },
            data: { totalPricePence: pricePence },
          });
        }
        const lowest = (plans: typeof rates) => Math.min(...plans.map(priceOf));
        for (const option of event.roomOptions) {
          const plans = option.ratePlans.filter((rate) => rate.active);
          if (plans.length)
            await tx.retreatRoomOption.update({
              where: { id: option.id },
              data: { pricePence: lowest(plans) },
            });
        }
        const active = event.roomOptions
          .filter((option) => option.active)
          .flatMap((option) => option.ratePlans.filter((rate) => rate.active));
        if (active.length) {
          const pricePence = lowest(active);
          const rule = event.depositRules[0];
          pricing = {
            pricePence,
            depositAmountPence:
              rule?.depositType === "percentage"
                ? Math.round((pricePence * (rule.depositPercentageBasisPoints || 0)) / 10000)
                : rule?.depositType === "fixed_amount"
                  ? Math.min(rule.fixedDepositAmountPence || 0, pricePence)
                  : pricePence,
          };
        }
      }

      const bookingClosesAt =
        changes.bookingClosesAt === undefined
          ? event.bookingClosesAt
          : changes.bookingClosesAt && new Date(changes.bookingClosesAt);
      if (
        changes.bookingClosesAt &&
        (bookingClosesAt! > event.startsAt ||
          (event.bookingOpensAt && bookingClosesAt! <= event.bookingOpensAt))
      )
        throw new Error("INVALID_CLOSING_TIME");

      // Enlarge the room first, so a place can never be sold that the room would refuse.
      if (event.dailyRoomName && capacity > event.capacity)
        await resizeSessionRoom(event.dailyRoomName, getRoomSize({ ...event, capacity }));
      // Always touched, so a payment page being opened now is asked to check the offer again.
      await tx.retreatDate.update({
        where: { id: event.id },
        data: { capacity, bookingClosesAt, ...pricing },
      });
      await createAdminActionLog(
        {
          actorUserId: input.actorUserId,
          actionType: "event_sales_updated",
          targetType: "retreat_date",
          targetId: event.id,
          oldValueJson: {
            capacity: event.capacity,
            bookingClosesAt: event.bookingClosesAt?.toISOString() || null,
            prices: event.roomOptions.flatMap((option) =>
              option.ratePlans.map((rate) => ({ id: rate.id, pricePence: rate.totalPricePence }))
            ),
          },
          newValueJson: changes,
        },
        tx
      );
      return event;
    },
    { timeout: 20000 }
  );
  if (before.dailyRoomName && changes.capacity && changes.capacity < before.capacity)
    // A room that stays too large is harmless, because tickets already stop at the new limit.
    await resizeSessionRoom(
      before.dailyRoomName,
      getRoomSize({ ...before, capacity: changes.capacity })
    ).catch((error) => console.error("Could not shrink the live room", error));
}

const rescheduleSchema = z.object({
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  expectedStartsAt: z.iso.datetime(),
  note: z.string().trim().max(1000).optional(),
});

/**
 * Moves an event and saves the email that tells everyone. With `preview`, only reports what would
 * happen. The caller sends the saved message.
 */
export async function rescheduleEvent(input: {
  retreatDateId: string;
  actorUserId: string;
  change: unknown;
  preview?: boolean;
}) {
  const change = rescheduleSchema.parse(input.change);
  const startsAt = new Date(change.startsAt);
  const endsAt = new Date(change.endsAt);
  if (
    startsAt <= new Date() ||
    endsAt <= startsAt ||
    endsAt.getTime() - startsAt.getTime() > 31 * DAY_MS
  )
    throw new Error("INVALID_DATES");

  const recipients = await listEventRecipients(input.retreatDateId, { includeBuyers: true });
  return db.$transaction(
    async (tx) => {
      await lockRetreatDate(tx, input.retreatDateId);
      const event = await tx.retreatDate.findUnique({
        where: { id: input.retreatDateId },
        include: {
          depositRules: { where: { active: true }, orderBy: { createdAt: "desc" }, take: 1 },
        },
      });
      if (!event) throw new Error("NOT_FOUND");
      if (
        ![...onSale, "draft"].includes(event.status) ||
        event.startsAt <= new Date() ||
        ["started", "ended"].includes(event.liveRoomState)
      )
        throw new Error("EVENT_NOT_EDITABLE");
      if (event.startsAt.toISOString() !== new Date(change.expectedStartsAt).toISOString())
        throw new Error("EVENT_CHANGED");
      if (
        event.startsAt.getTime() === startsAt.getTime() &&
        event.endsAt.getTime() === endsAt.getTime()
      )
        throw new Error("DATES_UNCHANGED");
      // This retreat's payment deadline is part of its published terms.
      const fixedDeadline = stirlingTerms(event, undefined, new Date(0))?.balanceDueAt;
      if (fixedDeadline && startsAt <= fixedDeadline) throw new Error("BEFORE_PAYMENT_DEADLINE");

      const closesTooLate = Boolean(event.bookingClosesAt && event.bookingClosesAt > startsAt);
      const lateEarlyBirds = {
        roomOption: { retreatDateId: event.id },
        earlyBirdEndsAt: { gte: startsAt },
      };
      const balances = {
        retreatDateId: event.id,
        bookingStatus: { in: ["deposit_paid" as const, "balance_due" as const] },
        balanceAmountPence: { gt: 0 },
        balanceDueAt: { gte: startsAt },
      };
      const moved = { ...event, startsAt, endsAt };
      const summary = {
        from: formatEventDates(event),
        to: formatEventDates(moved),
        recipientCount: event.status === "draft" ? 0 : recipients.length,
        balancesDueAfterStart: await tx.retreatBooking.count({ where: balances }),
        closingTimeRemoved: closesTooLate,
        earlyBirdRemoved: (await tx.retreatRatePlan.count({ where: lateEarlyBirds })) > 0,
        messageId: null as string | null,
      };
      if (input.preview) return summary;

      const rule = event.depositRules[0];
      const days = rule?.balanceDueDaysBeforeStart;
      // For new bookings only. People who have booked keep the date they agreed to.
      const balanceDueAt =
        event.balanceDueAt && typeof days === "number"
          ? new Date(startsAt.getTime() - days * DAY_MS)
          : event.balanceDueAt;
      await tx.retreatDate.update({
        where: { id: event.id },
        data: {
          startsAt,
          endsAt,
          balanceDueAt,
          ...(closesTooLate ? { bookingClosesAt: null } : {}),
          ...(event.bookingOpensAt && event.bookingOpensAt >= startsAt
            ? { bookingOpensAt: null }
            : {}),
        },
      });
      if (rule)
        await tx.retreatDepositRule.update({ where: { id: rule.id }, data: { balanceDueAt } });
      await tx.retreatRatePlan.updateMany({
        where: lateEarlyBirds,
        data: { earlyBirdPricePence: null, earlyBirdEndsAt: null },
      });
      // Reminders already sent were for the old date.
      const sentReminder = { retreatDateId: event.id, liveReminder24hSentAt: { not: null } };
      await tx.retreatBooking.updateMany({
        where: sentReminder,
        data: { liveReminder24hSentAt: null },
      });
      await tx.giftPurchase.updateMany({
        where: sentReminder,
        data: { liveReminder24hSentAt: null },
      });
      await tx.eventEmailSend.deleteMany({
        where: { retreatDateId: event.id, key: { startsWith: "setup:" } },
      });
      await tx.retreatOnlineAccessEntitlement.updateMany({
        where: { retreatDateId: event.id },
        data: {
          liveAccessStartsAt: new Date(startsAt.getTime() - 30 * 60_000),
          liveAccessEndsAt: retreatRoomExpiresAt(endsAt),
        },
      });
      if (summary.recipientCount) {
        const title = event.retreatTitleSnapshot;
        const message = await tx.eventMessage.create({
          data: {
            retreatDateId: event.id,
            kind: "rescheduled",
            subject: `New date or time: ${title}`,
            body: [
              `I've had to move ${title}.`,
              `It was: ${summary.from}\nIt's now: ${summary.to}`,
              ...(change.note ? [change.note] : []),
              `Your place has moved with it, so if the new time works for you there's nothing to do. If the ${getEventNoun(event)} is in your calendar, please open your booking and add it again.`,
              "If the new time doesn't work, reply to this email and we'll sort it out together.",
            ].join("\n\n"),
            createdByUserId: input.actorUserId,
          },
        });
        summary.messageId = message.id;
      }
      await createAdminActionLog(
        {
          actorUserId: input.actorUserId,
          actionType: "event_rescheduled",
          targetType: "retreat_date",
          targetId: event.id,
          oldValueJson: {
            startsAt: event.startsAt.toISOString(),
            endsAt: event.endsAt.toISOString(),
          },
          newValueJson: { startsAt: change.startsAt, endsAt: change.endsAt },
        },
        tx
      );
      // Files due at a set time keep the same distance from the workshop.
      const shift = startsAt.getTime() - event.startsAt.getTime();
      for (const file of await tx.workshopResource.findMany({
        where: { retreatDateId: event.id, release: "scheduled", releaseAt: { gt: new Date() } },
      }))
        await tx.workshopResource.update({
          where: { id: file.id },
          data: { releaseAt: new Date(file.releaseAt!.getTime() + shift) },
        });
      // Last, so nothing is saved if the live room can't be moved.
      if (event.dailyRoomName)
        await updateSessionRoomTimes(event.dailyRoomName, startsAt, retreatRoomExpiresAt(endsAt));
      return summary;
    },
    { timeout: 20000 }
  );
}
export type ReschedulePreviewDto = Awaited<ReturnType<typeof rescheduleEvent>>;
