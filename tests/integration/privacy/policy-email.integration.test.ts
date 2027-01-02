import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/postmark/client", async () => {
  const { db } = await import("@/lib/db");
  return {
    sendPostmarkReactEmail: async (input: {
      to: string;
      userId: string;
      subject: string;
      tag: string;
      templateKey: string;
    }) => {
      sent.push(input.userId);
      await db.emailDelivery.create({
        data: {
          toEmail: input.to,
          userId: input.userId,
          subject: input.subject,
          tag: input.tag,
          templateKey: input.templateKey,
          payloadJson: {},
        },
      });
    },
  };
});

import { db } from "@/lib/db";
import {
  POLICY_EMAIL_TEMPLATE,
  countPeopleToTell,
  sendPolicyEmails,
} from "@/lib/privacy/policy-email";
import { LEGAL_DOCUMENTS_BY_SLUG } from "@/data/legal-documents";

const PREFIX = "policy-email-";
const effective = new Date(`${LEGAL_DOCUMENTS_BY_SLUG.privacy.effectiveDate}T00:00:00.000Z`);
const days = (count: number) => new Date(effective.getTime() + count * 86_400_000);
const addUser = (data: { createdAt?: Date; deletedAt?: Date } = {}) =>
  db.user.create({
    data: { email: `${PREFIX}${randomUUID()}@example.test`, createdAt: days(-30), ...data },
  });

const clear = async () => {
  await db.emailDelivery.deleteMany({ where: { templateKey: POLICY_EMAIL_TEMPLATE } });
  await db.adminActionLog.deleteMany({ where: { actionType: "privacy_policy_emailed" } });
  await db.user.deleteMany({ where: { email: { startsWith: PREFIX } } });
};
beforeEach(async () => {
  sent.length = 0;
  await clear();
});
afterAll(clear);

it("tells each person with an account once, after the policy takes effect", async () => {
  const user = await addUser();
  const joinedAfter = await addUser({ createdAt: days(1) });
  const deleted = await addUser({ deletedAt: days(-1) });

  expect(await countPeopleToTell(days(-1))).toBe(0);
  await expect(sendPolicyEmails(user.id, days(-1))).rejects.toThrow("isn't in effect yet");
  expect(sent).toEqual([]);

  let result = await sendPolicyEmails(user.id, days(2));
  while (result.left) result = await sendPolicyEmails(user.id, days(2));
  expect(sent.filter((id) => id === user.id)).toHaveLength(1);
  expect(sent).not.toContain(joinedAfter.id);
  expect(sent).not.toContain(deleted.id);

  const before = sent.length;
  expect(await sendPolicyEmails(user.id, days(3))).toEqual({ sent: 0, left: 0 });
  expect(sent).toHaveLength(before);

  await db.emailDelivery.deleteMany({ where: { templateKey: POLICY_EMAIL_TEMPLATE } });
  expect(await countPeopleToTell(days(366))).toBe(0);
});
