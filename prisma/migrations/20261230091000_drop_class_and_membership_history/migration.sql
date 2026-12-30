-- Run this AFTER the code that stops using these tables is live, never before:
-- the previous version of the site still reads them. Take a backup first; this cannot be undone.
--
-- Removes the history of online classes, memberships, class credits and referrals.
-- Payments themselves stay in "BillingEvent" and in Stripe.

-- Stop, changing nothing, if anyone still has something of value here.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "MembershipSubscription" WHERE "status" IN ('active', 'paused', 'past_due') AND "plan" <> 'instructor') THEN
    RAISE EXCEPTION 'Not dropped: there are class memberships that have not ended.';
  END IF;
  IF EXISTS (SELECT 1 FROM "CreditLedgerEntry" WHERE "expiresAt" IS NULL OR "expiresAt" > now() GROUP BY "userId" HAVING SUM("amount") > 0) THEN
    RAISE EXCEPTION 'Not dropped: someone has unspent class credits.';
  END IF;
  IF EXISTS (SELECT 1 FROM "ReferralLedgerEntry" GROUP BY "userId" HAVING SUM("amountPence") > 0) THEN
    RAISE EXCEPTION 'Not dropped: someone has an unspent referral balance.';
  END IF;
  IF EXISTS (SELECT 1 FROM "BillingRefund" WHERE "status" = 'pending') THEN
    RAISE EXCEPTION 'Not dropped: there are membership refunds still in progress.';
  END IF;
  IF EXISTS (SELECT 1 FROM "ClassBooking" b JOIN "ClassSession" s ON s."id" = b."sessionId" WHERE b."status" = 'booked' AND s."status" = 'scheduled' AND s."startsAtUtc" > now()) THEN
    RAISE EXCEPTION 'Not dropped: there are bookings for classes that have not happened yet.';
  END IF;
END $$;

ALTER TABLE "User" DROP CONSTRAINT "User_referredByUserId_fkey";
ALTER TABLE "ReplayAsset" DROP CONSTRAINT "ReplayAsset_classSessionId_fkey";
ALTER TABLE "ReferralLedgerEntry" DROP CONSTRAINT "ReferralLedgerEntry_userId_fkey";
ALTER TABLE "ReferralLedgerEntry" DROP CONSTRAINT "ReferralLedgerEntry_appliedToBillingEventId_fkey";
ALTER TABLE "MembershipSubscription" DROP CONSTRAINT "MembershipSubscription_userId_fkey";
ALTER TABLE "SubscriptionComplianceEvent" DROP CONSTRAINT "SubscriptionComplianceEvent_userId_fkey";
ALTER TABLE "SubscriptionComplianceEvent" DROP CONSTRAINT "SubscriptionComplianceEvent_membershipId_fkey";
ALTER TABLE "CreditLedgerEntry" DROP CONSTRAINT "CreditLedgerEntry_userId_fkey";
ALTER TABLE "CreditLedgerEntry" DROP CONSTRAINT "CreditLedgerEntry_createdByUserId_fkey";
ALTER TABLE "BillingRefund" DROP CONSTRAINT "BillingRefund_userId_fkey";
ALTER TABLE "BillingRefund" DROP CONSTRAINT "BillingRefund_actorUserId_fkey";
ALTER TABLE "BillingRefund" DROP CONSTRAINT "BillingRefund_membershipId_fkey";
ALTER TABLE "UserNotificationPreference" DROP CONSTRAINT "UserNotificationPreference_userId_fkey";
ALTER TABLE "ClassSession" DROP CONSTRAINT "ClassSession_instructorUserId_fkey";
ALTER TABLE "ClassSession" DROP CONSTRAINT "ClassSession_cancelledByUserId_fkey";
ALTER TABLE "ClassBooking" DROP CONSTRAINT "ClassBooking_sessionId_fkey";
ALTER TABLE "ClassBooking" DROP CONSTRAINT "ClassBooking_userId_fkey";
ALTER TABLE "ClassBooking" DROP CONSTRAINT "ClassBooking_creditLedgerEntryId_fkey";
ALTER TABLE "ClassBooking" DROP CONSTRAINT "ClassBooking_attendanceMarkedByUserId_fkey";
ALTER TABLE "ClassAttendanceEvent" DROP CONSTRAINT "ClassAttendanceEvent_sessionId_fkey";
ALTER TABLE "ClassAttendanceEvent" DROP CONSTRAINT "ClassAttendanceEvent_bookingId_fkey";
ALTER TABLE "ClassAttendanceEvent" DROP CONSTRAINT "ClassAttendanceEvent_userId_fkey";

DROP INDEX "User_referralCode_key";
DROP INDEX "ReplayAsset_classSessionId_key";

ALTER TABLE "User" DROP COLUMN "referralCode",
DROP COLUMN "referredByUserId";

ALTER TABLE "ReplayAsset" DROP COLUMN "classSessionId";

ALTER TABLE "BillingMetricDaily" DROP COLUMN "activeMembersCount",
DROP COLUMN "churnedMembersCount",
DROP COLUMN "mrrPence";

DROP TABLE "ReferralLedgerEntry";
DROP TABLE "MembershipSubscription";
DROP TABLE "SubscriptionComplianceEvent";
DROP TABLE "CreditLedgerEntry";
DROP TABLE "BillingRefund";
DROP TABLE "UserNotificationPreference";
DROP TABLE "ClassSession";
DROP TABLE "ClassBooking";
DROP TABLE "ClassAttendanceEvent";

DROP TYPE "ReferralLedgerType";
DROP TYPE "MembershipPlan";
DROP TYPE "MembershipBillingInterval";
DROP TYPE "MembershipStatus";
DROP TYPE "SubscriptionComplianceEventKind";
DROP TYPE "BillingRefundStatus";
DROP TYPE "CreditEntryType";
DROP TYPE "ClassSessionStatus";
DROP TYPE "ClassBookingStatus";
DROP TYPE "BookingEntitlementType";
DROP TYPE "AttendanceSource";
DROP TYPE "ClassAttendanceEventType";
DROP TYPE "PostClassFeeling";
