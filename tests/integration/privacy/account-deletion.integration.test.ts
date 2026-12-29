import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { encode } from "next-auth/jwt";
import { afterAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";

vi.mock("@/lib/postmark/client", () => ({ sendPostmarkReactEmail: vi.fn() }));
const { handlers } = await import("@/lib/auth");
const { executePrivacyDeletion } = await import("@/lib/privacy/service");

const domain = `@deletion-${randomUUID()}.example.test`;
const users: string[] = [];
async function createUser(role: "student" | "owner_admin" = "student") {
  const user = await db.user.create({
    data: { email: `${randomUUID()}${domain}`, firstName: "Sam", lastName: "Lee", role },
  });
  users.push(user.id);
  return user;
}
afterAll(async () => {
  await db.adminActionLog.deleteMany({ where: { actorUserId: { in: users } } });
  await db.privacyRequest.deleteMany({ where: { userId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
});

const deletedAt = async (id: string) =>
  (await db.user.findUniqueOrThrow({ where: { id } })).deletedAt;
const soon = new Date(Date.now() + 10 * 86400000);
const later = new Date(Date.now() + 40 * 86400000);

async function addMembership(userId: string, values: object) {
  return db.membershipSubscription.create({
    data: {
      userId,
      plan: "movewell",
      status: "active",
      pricePence: 4000,
      classesPerWeek: 1,
      stripeSubscriptionId: `sub_${randomUUID()}`,
      stripeCurrentPeriodEnd: soon,
      ...values,
    },
  });
}
async function addCoaching(userId: string, values: object | null) {
  const stripeSubscriptionId = `sub_${randomUUID()}`;
  await db.coachingClientProfile.create({
    data: {
      userId,
      tier: "coaching",
      status: "active",
      stripeSubscriptionId,
      ...(values
        ? {
            subscriptionProjection: {
              create: {
                stripeSubscriptionId,
                status: "active",
                unitAmountPence: 18000,
                interval: "month",
                currentPeriodEnd: soon,
                lastStripeEventAt: new Date(),
                ...values,
              },
            },
          }
        : {}),
    },
  });
}

describe("deleting your own account while a subscription could charge again", () => {
  it.each([
    ["active", {}],
    ["paused", { status: "paused" }],
    ["past due", { status: "past_due" }],
    ["past due, already set to end", { status: "past_due", cancelAtPeriodEnd: true }],
  ])("is refused for a membership that is %s", async (_label, values) => {
    const { id } = await createUser();
    await addMembership(id, values);
    await expect(executePrivacyDeletion(id, id)).rejects.toThrow("ACTIVE_SUBSCRIPTION");
    expect(await deletedAt(id)).toBeNull();
  });

  it("is refused while an unpaid membership invoice is being chased", async () => {
    const { id } = await createUser();
    const membership = await addMembership(id, { status: "paused", cancelAtPeriodEnd: true });
    await db.membershipDunningCase.create({
      data: {
        userId: id,
        membershipId: membership.id,
        status: "suspended",
        firstFailedAt: new Date(),
        lastFailedAt: new Date(),
        graceEndsAt: new Date(),
      },
    });
    await expect(executePrivacyDeletion(id, id)).rejects.toThrow("ACTIVE_SUBSCRIPTION");
  });

  it.each([
    ["active", {}],
    ["in a trial", { status: "trialing" }],
    ["paused", { status: "paused" }],
    ["past due", { status: "past_due", cancelAtPeriodEnd: true }],
    ["unpaid", { status: "unpaid" }],
    ["ending only after another payment", { cancelAt: later }],
    ["not yet copied from Stripe", null],
  ])("is refused for coaching that is %s", async (_label, values) => {
    const { id } = await createUser();
    await addCoaching(id, values);
    await expect(executePrivacyDeletion(id, id)).rejects.toThrow("ACTIVE_SUBSCRIPTION");
    expect(await deletedAt(id)).toBeNull();
  });

  it.each([
    ["no subscription", async () => {}],
    ["a membership set to end", (id: string) => addMembership(id, { cancelAtPeriodEnd: true })],
    ["an old membership", (id: string) => addMembership(id, { status: "cancelled" })],
    ["a free membership", (id: string) => addMembership(id, { stripeSubscriptionId: null })],
    ["coaching set to end", (id: string) => addCoaching(id, { cancelAtPeriodEnd: true })],
    ["coaching ending with this period", (id: string) => addCoaching(id, { cancelAt: soon })],
    [
      "coaching that has ended",
      (id: string) => addCoaching(id, { status: "canceled", endedAt: new Date() }),
    ],
  ])("goes ahead with %s", async (_label, prepare) => {
    const { id } = await createUser();
    await prepare(id);
    await executePrivacyDeletion(id, id);
    expect(await deletedAt(id)).not.toBeNull();
  });

  // How this should behave is still to be agreed, so it is unchanged for now.
  it("still goes ahead when an admin does it", async () => {
    const [admin, member] = [await createUser("owner_admin"), await createUser()];
    await addMembership(member.id, {});
    await executePrivacyDeletion(admin.id, member.id);
    expect(await deletedAt(member.id)).not.toBeNull();
  });
});

describe("website logins after deletion", () => {
  const signedInUser = async (user: { id: string; email: string; role: string }) => {
    const token = await encode({
      token: { id: user.id, sub: user.id, email: user.email, role: user.role, name: "Sam Lee" },
      secret: process.env.AUTH_SECRET!,
      salt: "authjs.session-token",
    });
    const response = await handlers.GET(
      new NextRequest("http://localhost:3000/api/auth/session", {
        headers: { cookie: `authjs.session-token=${token}` },
      })
    );
    return ((await response.json()) as { user?: { id: string; role: string } } | null)?.user;
  };

  it.each(["student", "owner_admin"] as const)("ends an existing %s login", async (role) => {
    const user = await createUser(role);
    expect(await signedInUser(user)).toMatchObject({ id: user.id, role });
    await executePrivacyDeletion(user.id, user.id);
    expect(await signedInUser(user)).toBeUndefined();
  });
});
