import "server-only";

import type { Prisma } from "@prisma/client";
import { createAdminActionLog } from "@/lib/admin/action-log-service";
import { badRequest, forbidden, notFound } from "@/lib/api/errors";
import { isOwnerAdminRole } from "@/lib/authz/roles";
import { db } from "@/lib/db";
import { getPrivateRecordsEmail } from "@/lib/env";
import { RECORD_PURPOSES, type RecordPurpose } from "@/lib/privacy/record-purposes";

const SEARCH_LIMIT = 20;

/**
 * Only Shruti's own login, not everyone with an admin role. Checked against the account as it is
 * now, because a login remembers the role and address it started with.
 */
export async function requireRecordsKeeper(userId: string | undefined) {
  const user = userId
    ? await db.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, role: true, emailVerified: true, deletedAt: true },
      })
    : null;
  if (
    !user ||
    user.deletedAt ||
    !user.emailVerified ||
    !isOwnerAdminRole(user.role) ||
    user.email.trim().toLowerCase() !== getPrivateRecordsEmail()
  )
    throw forbidden("Only Shruti's own login can open private records.");
  return user.id;
}

const summary = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  userId: true,
} satisfies Prisma.ParticipationPersonSelect;

const toSummary = (person: Prisma.ParticipationPersonGetPayload<{ select: typeof summary }>) => ({
  id: person.id,
  name: [person.firstName, person.lastName].filter(Boolean).join(" ") || "No name given",
  email: person.email,
  hasAccount: Boolean(person.userId),
});

/** Names and email addresses only. Seeing anything more means opening the record, with a reason. */
export async function searchPrivateRecords(query: string) {
  const text = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (text.length < 2) throw badRequest("Enter at least 2 letters of a name or email address.");
  const found = await db.participationPerson.findMany({
    where: { OR: [{ email: { contains: text } }, { nameKey: { contains: text } }] },
    select: { ...summary, joinedTo: { select: summary } },
    orderBy: { nameKey: "asc" },
    take: SEARCH_LIMIT + 1,
  });
  const people = new Map(
    found.slice(0, SEARCH_LIMIT).map((person) => {
      const main = person.joinedTo || person;
      return [main.id, toSummary(main)] as const;
    })
  );
  return { people: [...people.values()], more: found.length > SEARCH_LIMIT };
}

/** Logs the opening first. If that can't be saved, the record isn't shown. */
export async function openPrivateRecord(
  actorUserId: string,
  personId: string,
  access: { purpose: RecordPurpose; note: string }
) {
  return db.$transaction(async (tx) => {
    const person = await tx.participationPerson.findUnique({
      where: { id: personId },
      select: {
        ...summary,
        phone: true,
        dob: true,
        joined: { select: summary, orderBy: { createdAt: "asc" } },
      },
    });
    if (!person) throw notFound("That record no longer exists.");
    await createAdminActionLog(
      {
        actorUserId,
        actionType: "private_record_opened",
        targetType: "participation_person",
        targetId: person.id,
        reason: `${RECORD_PURPOSES[access.purpose]}: ${access.note.trim()}`,
      },
      tx
    );
    const records = await tx.participationRecord.findMany({
      where: { personId: { in: [person.id, ...person.joined.map(({ id }) => id)] } },
      select: {
        id: true,
        type: true,
        occurredAt: true,
        endsAt: true,
        dataJson: true,
        activityId: true,
      },
      orderBy: [{ occurredAt: "desc" }, { id: "asc" }],
    });
    // Each activity, newest first, followed by everything that was copied for it.
    const grouped = records
      .filter(({ activityId }) => !activityId)
      .flatMap((activity) => [
        activity,
        ...records.filter(({ activityId }) => activityId === activity.id),
      ]);
    return {
      ...toSummary(person),
      phone: person.phone,
      dob: person.dob,
      joined: person.joined.map(toSummary),
      records: grouped.map(({ dataJson, activityId, ...record }) => ({
        ...record,
        partOf: activityId,
        data: dataJson,
      })),
    };
  });
}

/** People who might be someone already recorded. Nobody is joined without Shruti's decision. */
export async function listUncertainPeople() {
  const people = await db.participationPerson.findMany({
    where: { needsReview: true },
    select: summary,
    orderBy: { createdAt: "asc" },
  });
  const others = await db.participationPerson.findMany({
    where: { email: { in: people.map(({ email }) => email) }, joinedToId: null },
    select: summary,
    orderBy: { createdAt: "asc" },
  });
  return people.map((person) => ({
    ...toSummary(person),
    couldBe: others
      .filter((other) => other.email === person.email && other.id !== person.id)
      .map(toSummary),
  }));
}

/** With `sameAsId`, the two are shown together from now on. Without it, they stay separate. */
export async function decideWhoItIs(actorUserId: string, personId: string, sameAsId?: string) {
  return db.$transaction(async (tx) => {
    const person = await tx.participationPerson.findUnique({ where: { id: personId } });
    if (!person) throw notFound("That record no longer exists.");
    if (sameAsId) {
      const other = await tx.participationPerson.findUnique({ where: { id: sameAsId } });
      if (!other || other.id === person.id || other.joinedToId || other.email !== person.email)
        throw badRequest("Those two records can't be joined.");
      await tx.participationPerson.updateMany({
        where: { joinedToId: person.id },
        data: { joinedToId: other.id },
      });
    }
    await tx.participationPerson.update({
      where: { id: person.id },
      data: { joinedToId: sameAsId || null, needsReview: false, reviewReason: null },
    });
    await createAdminActionLog(
      {
        actorUserId,
        actionType: sameAsId ? "private_records_joined" : "private_records_kept_separate",
        targetType: "participation_person",
        targetId: person.id,
        metadataJson: sameAsId ? { joinedToId: sameAsId } : undefined,
      },
      tx
    );
    return { id: sameAsId || person.id };
  });
}
