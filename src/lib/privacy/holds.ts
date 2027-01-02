import "server-only";

import type { Prisma } from "@prisma/client";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { badRequest, notFound } from "@/lib/api/errors";
import { db } from "@/lib/db";

const normaliseEmail = (email: string) => email.trim().toLowerCase();

/** Review dates are chosen as a day, so they're stored as midnight UTC. */
function parseReviewDate(value: string, now: Date) {
  const date = new Date(`${value}T00:00:00.000Z`);
  const latest = new Date(now);
  latest.setUTCFullYear(latest.getUTCFullYear() + 1);
  if (Number.isNaN(date.getTime()) || date <= now || date > latest)
    throw badRequest("Choose a review date within the next 12 months.");
  return date;
}

/** The hold that stops this account being deleted, if there is one. */
export async function findAccountHold(
  userId: string,
  now = new Date(),
  client: Prisma.TransactionClient = db
) {
  const user = await client.user.findUnique({
    where: { id: userId },
    select: { email: true, legalHoldUntil: true },
  });
  if (!user) return null;
  const holds = await client.legalHold.findMany({
    where: { liftedAt: null, OR: [{ userId }, { email: normaliseEmail(user.email) }] },
    select: { tellPerson: true },
  });
  const dated = Boolean(user.legalHoldUntil && user.legalHoldUntil > now);
  if (!holds.length && !dated) return null;
  // One hold that mustn't be mentioned is enough to say nothing.
  return { tellPerson: holds.every((hold) => hold.tellPerson) };
}

/** Everyone on hold, for work that covers many people at once. */
export async function getHeldPeople(now = new Date()) {
  const [holds, dated] = await Promise.all([
    db.legalHold.findMany({ where: { liftedAt: null }, select: { userId: true, email: true } }),
    db.user.findMany({
      where: { legalHoldUntil: { gt: now } },
      select: { id: true, email: true },
    }),
  ]);
  const userIds = new Set([...holds.flatMap((h) => h.userId || []), ...dated.map((u) => u.id)]);
  const emails = new Set([...holds, ...dated].map((person) => normaliseEmail(person.email)));
  return {
    userIds: [...userIds],
    emails: [...emails],
    includes: (person: { userId?: string | null; email?: string | null }) =>
      Boolean(
        (person.userId && userIds.has(person.userId)) ||
        (person.email && emails.has(normaliseEmail(person.email)))
      ),
  };
}

export async function listLegalHolds() {
  const holds = await db.legalHold.findMany({ orderBy: [{ reviewOn: "asc" }] });
  return holds.map((hold) => ({
    id: hold.id,
    name: hold.name,
    email: hold.email,
    hasAccount: Boolean(hold.userId),
    reason: hold.reason,
    tellPerson: hold.tellPerson,
    reviewOn: hold.reviewOn,
    createdAt: hold.createdAt,
    liftedAt: hold.liftedAt,
    liftReason: hold.liftReason,
  }));
}

type NewHold = {
  /** A participation record, when the hold is added from one. */
  personId?: string;
  email?: string;
  name?: string;
  reason: string;
  tellPerson: boolean;
  reviewOn: string;
  /** Needed when the email address isn't found anywhere, as it may be mistyped. */
  confirmUnknown?: boolean;
};

export async function addLegalHold(actorUserId: string, input: NewHold, now = new Date()) {
  const reviewOn = parseReviewDate(input.reviewOn, now);
  const person = input.personId
    ? await db.participationPerson.findUnique({ where: { id: input.personId } })
    : null;
  if (input.personId && !person) throw notFound("That record no longer exists.");
  const email = normaliseEmail(person?.email || input.email || "");
  if (!email) throw badRequest("Enter their email address.");

  const sameEmail = { equals: email, mode: "insensitive" as const };
  const user = await db.user.findFirst({ where: { email: sameEmail }, select: { id: true } });
  const userId = person?.userId || user?.id || null;
  if (!userId && !person && !input.confirmUnknown) {
    const found = await Promise.all([
      db.participationPerson.count({ where: { email } }),
      db.retreatBooking.count({
        where: { OR: [{ purchaserEmail: sameEmail }, { attendeeEmail: sameEmail }] },
      }),
      db.retreatAttendee.count({ where: { email: sameEmail } }),
      db.coachingApplication.count({ where: { applicantEmail: sameEmail } }),
      db.contactSubmission.count({ where: { email: sameEmail } }),
    ]);
    if (!found.some(Boolean))
      throw badRequest(
        "We can't find anyone with that email address. Check the spelling, or confirm that you want to add the hold anyway.",
        { unknownEmail: true }
      );
  }

  return db.$transaction(async (tx) => {
    const hold = await tx.legalHold.create({
      data: {
        userId,
        email,
        name:
          input.name?.trim() ||
          [person?.firstName, person?.lastName].filter(Boolean).join(" ") ||
          null,
        reason: input.reason.trim(),
        tellPerson: input.tellPerson,
        reviewOn,
        createdByUserId: actorUserId,
      },
    });
    // The reason stays on the hold, because more people can read the audit log.
    await createAdminActionLog(
      { actorUserId, actionType: "legal_hold_added", targetType: "legal_hold", targetId: hold.id },
      tx
    );
    return { id: hold.id };
  });
}

export async function updateLegalHold(
  actorUserId: string,
  id: string,
  change: { action: "review"; reviewOn: string } | { action: "lift"; reason: string },
  now = new Date()
) {
  const data =
    change.action === "review"
      ? { reviewOn: parseReviewDate(change.reviewOn, now) }
      : { liftedAt: now, liftedByUserId: actorUserId, liftReason: change.reason.trim() };
  return db.$transaction(async (tx) => {
    const updated = await tx.legalHold.updateMany({ where: { id, liftedAt: null }, data });
    if (!updated.count) throw notFound("That hold has already been lifted.");
    await createAdminActionLog(
      {
        actorUserId,
        actionType: change.action === "review" ? "legal_hold_reviewed" : "legal_hold_lifted",
        targetType: "legal_hold",
        targetId: id,
      },
      tx
    );
    return { id };
  });
}
