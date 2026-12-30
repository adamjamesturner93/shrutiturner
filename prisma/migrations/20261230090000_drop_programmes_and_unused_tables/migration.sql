-- Run this AFTER the code that stops using these tables is live, never before:
-- the previous version of the site still reads them. Take a backup first; this cannot be undone.
--
-- Removes the programmes feature and tables that nothing has used since classes ended.

-- Stop, changing nothing, if there is anything here that someone may still need.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "SmallGroupProgrammeEnrollment" WHERE "status" IN ('active', 'waitlist') OR "paidAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'Not dropped: there are active or paid programme enrolments.';
  END IF;
  IF EXISTS (SELECT 1 FROM "GiftPurchase" WHERE "type" = 'small_group' AND "status" IN ('purchased', 'pending_payment')) THEN
    RAISE EXCEPTION 'Not dropped: there are programme gifts that have not been redeemed.';
  END IF;
  IF EXISTS (SELECT 1 FROM "CoachingCheckIn") OR EXISTS (SELECT 1 FROM "CoachingSession") THEN
    RAISE EXCEPTION 'Not dropped: there are coaching check-in or session records.';
  END IF;
  IF EXISTS (SELECT 1 FROM "IncidentLog") OR EXISTS (SELECT 1 FROM "ParticipantModerationAction") OR EXISTS (SELECT 1 FROM "SessionParticipantBlock") THEN
    RAISE EXCEPTION 'Not dropped: there are safety incident or moderation records.';
  END IF;
END $$;

-- Health clearances given for a programme. Those for workshops and retreats stay.
DELETE FROM "OfferingClearance" WHERE "offeringKey" LIKE 'programme:%';

ALTER TABLE "IncidentLog" DROP CONSTRAINT "IncidentLog_sessionId_fkey";
ALTER TABLE "IncidentLog" DROP CONSTRAINT "IncidentLog_affectedUserId_fkey";
ALTER TABLE "IncidentLog" DROP CONSTRAINT "IncidentLog_actorUserId_fkey";
ALTER TABLE "ReplayAsset" DROP CONSTRAINT "ReplayAsset_smallGroupProgrammeId_fkey";
ALTER TABLE "ReplayAsset" DROP CONSTRAINT "ReplayAsset_smallGroupProgrammeSessionId_fkey";
ALTER TABLE "RefundRule" DROP CONSTRAINT "RefundRule_publishedByUserId_fkey";
ALTER TABLE "ParticipantModerationAction" DROP CONSTRAINT "ParticipantModerationAction_sessionId_fkey";
ALTER TABLE "ParticipantModerationAction" DROP CONSTRAINT "ParticipantModerationAction_userId_fkey";
ALTER TABLE "ParticipantModerationAction" DROP CONSTRAINT "ParticipantModerationAction_actorUserId_fkey";
ALTER TABLE "SessionParticipantBlock" DROP CONSTRAINT "SessionParticipantBlock_sessionId_fkey";
ALTER TABLE "SessionParticipantBlock" DROP CONSTRAINT "SessionParticipantBlock_userId_fkey";
ALTER TABLE "SessionParticipantBlock" DROP CONSTRAINT "SessionParticipantBlock_actorUserId_fkey";
ALTER TABLE "ReferralEvent" DROP CONSTRAINT "ReferralEvent_referrerUserId_fkey";
ALTER TABLE "ReferralEvent" DROP CONSTRAINT "ReferralEvent_referredUserId_fkey";
ALTER TABLE "ReferralLedgerEntry" DROP CONSTRAINT "ReferralLedgerEntry_eventId_fkey";
ALTER TABLE "MembershipDunningCase" DROP CONSTRAINT "MembershipDunningCase_userId_fkey";
ALTER TABLE "MembershipDunningCase" DROP CONSTRAINT "MembershipDunningCase_membershipId_fkey";
ALTER TABLE "ClassTimetableRule" DROP CONSTRAINT "ClassTimetableRule_instructorUserId_fkey";
ALTER TABLE "ClassTimetableRule" DROP CONSTRAINT "ClassTimetableRule_createdByUserId_fkey";
ALTER TABLE "ClassTimetableExclusion" DROP CONSTRAINT "ClassTimetableExclusion_timetableRuleId_fkey";
ALTER TABLE "ClassSession" DROP CONSTRAINT "ClassSession_timetableRuleId_fkey";
ALTER TABLE "ClassWaitlistEntry" DROP CONSTRAINT "ClassWaitlistEntry_sessionId_fkey";
ALTER TABLE "ClassWaitlistEntry" DROP CONSTRAINT "ClassWaitlistEntry_userId_fkey";
ALTER TABLE "ClassSessionEvent" DROP CONSTRAINT "ClassSessionEvent_sessionId_fkey";
ALTER TABLE "RetreatDate" DROP CONSTRAINT "RetreatDate_refundRuleId_fkey";
ALTER TABLE "GiftPurchase" DROP CONSTRAINT "GiftPurchase_smallGroupProgrammeId_fkey";
ALTER TABLE "CoachingSession" DROP CONSTRAINT "CoachingSession_clientProfileId_fkey";
ALTER TABLE "CoachingCheckIn" DROP CONSTRAINT "CoachingCheckIn_clientProfileId_fkey";
ALTER TABLE "SmallGroupProgramme" DROP CONSTRAINT "SmallGroupProgramme_definitionId_fkey";
ALTER TABLE "SmallGroupProgramme" DROP CONSTRAINT "SmallGroupProgramme_refundRuleId_fkey";
ALTER TABLE "SmallGroupProgrammeSession" DROP CONSTRAINT "SmallGroupProgrammeSession_programmeId_fkey";
ALTER TABLE "SmallGroupProgrammeSession" DROP CONSTRAINT "SmallGroupProgrammeSession_instructorUserId_fkey";
ALTER TABLE "SmallGroupProgrammeEnrollment" DROP CONSTRAINT "SmallGroupProgrammeEnrollment_programmeId_fkey";
ALTER TABLE "SmallGroupProgrammeEnrollment" DROP CONSTRAINT "SmallGroupProgrammeEnrollment_userId_fkey";
ALTER TABLE "SmallGroupProgrammeEnrollment" DROP CONSTRAINT "SmallGroupProgrammeEnrollment_giftPurchaseId_fkey";
ALTER TABLE "SmallGroupProgrammeInstructorAssignment" DROP CONSTRAINT "SmallGroupProgrammeInstructorAssignment_programmeId_fkey";
ALTER TABLE "SmallGroupProgrammeInstructorAssignment" DROP CONSTRAINT "SmallGroupProgrammeInstructorAssignment_userId_fkey";
ALTER TABLE "ProgrammeWeek" DROP CONSTRAINT "ProgrammeWeek_programmeId_fkey";
ALTER TABLE "ProgrammeWeek" DROP CONSTRAINT "ProgrammeWeek_sessionId_fkey";
ALTER TABLE "OfferingClearance" DROP CONSTRAINT "OfferingClearance_programmeId_fkey";
ALTER TABLE "ProgrammePost" DROP CONSTRAINT "ProgrammePost_programmeId_fkey";
ALTER TABLE "ProgrammePost" DROP CONSTRAINT "ProgrammePost_authorId_fkey";
ALTER TABLE "ProgrammePost" DROP CONSTRAINT "ProgrammePost_parentId_fkey";
ALTER TABLE "ProgrammeMessage" DROP CONSTRAINT "ProgrammeMessage_programmeId_fkey";

DROP INDEX "ReplayAsset_smallGroupProgrammeId_idx";
DROP INDEX "ReplayAsset_smallGroupProgrammeSessionId_idx";
DROP INDEX "RetreatDate_refundRuleId_idx";
DROP INDEX "GiftPurchase_smallGroupProgrammeId_status_idx";
DROP INDEX "OfferingClearance_programmeId_status_idx";

ALTER TABLE "User" DROP COLUMN "authCode",
DROP COLUMN "authCodeExpiry";

ALTER TABLE "ReplayAsset" DROP COLUMN "smallGroupProgrammeId",
DROP COLUMN "smallGroupProgrammeSessionId";

ALTER TABLE "PlatformSetting" DROP COLUMN "programmeCatalogueEmpty",
DROP COLUMN "programmeCatalogueIntro";

ALTER TABLE "RetreatDate" DROP COLUMN "refundRuleId";

ALTER TABLE "GiftPurchase" DROP COLUMN "smallGroupProgrammeId";

ALTER TABLE "OfferingClearance" DROP COLUMN "programmeId";

DROP TABLE "IncidentLog";
DROP TABLE "RefundRule";
DROP TABLE "ParticipantModerationAction";
DROP TABLE "SessionParticipantBlock";
DROP TABLE "ReferralEvent";
DROP TABLE "MembershipDunningCase";
DROP TABLE "ClassTimetableRule";
DROP TABLE "ClassTimetableExclusion";
DROP TABLE "ClassWaitlistEntry";
DROP TABLE "ClassSessionEvent";
DROP TABLE "EmailAudienceSnapshot";
DROP TABLE "ClassOperationalSettings";
DROP TABLE "CoachingSession";
DROP TABLE "CoachingCheckIn";
DROP TABLE "ProgrammeDefinition";
DROP TABLE "SmallGroupProgramme";
DROP TABLE "SmallGroupProgrammeSession";
DROP TABLE "SmallGroupProgrammeEnrollment";
DROP TABLE "SmallGroupProgrammeInstructorAssignment";
DROP TABLE "ThemedWeek";
DROP TABLE "ProgrammeWeek";
DROP TABLE "ProgrammePost";
DROP TABLE "ProgrammeMessage";

DROP TYPE "IncidentCategory";
DROP TYPE "ReferralEventStatus";
DROP TYPE "MembershipDunningStatus";
DROP TYPE "ClassWaitlistStatus";
DROP TYPE "ClassSessionEventType";
DROP TYPE "CoachingSessionStatus";
DROP TYPE "CoachingCheckInCadence";
DROP TYPE "CoachingCheckInStatus";
DROP TYPE "ParticipantModerationActionType";
DROP TYPE "SmallGroupProgrammeStatus";
DROP TYPE "SmallGroupSessionStatus";
DROP TYPE "SmallGroupEnrollmentStatus";
DROP TYPE "CohortState";
