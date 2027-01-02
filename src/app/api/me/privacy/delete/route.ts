import { describeWhatIsKept, executePrivacyDeletion } from "@/lib/privacy/service";
import { getActivity } from "@/lib/privacy/activity";
import { canWithdrawHealthConsent } from "@/lib/privacy/withdraw-consent";
import { apiOk, badRequest, handleApiRoute } from "@/lib/api/route";

/** What to tell someone before they delete their account or health information. */
export const GET = handleApiRoute(
  async ({ sessionUser }) => {
    const { current } = await getActivity(sessionUser!.id);
    return apiOk({
      current,
      canWithdrawHealth: canWithdrawHealthConsent(),
      kept: describeWhatIsKept(),
    });
  },
  { auth: "user" }
);

export const POST = handleApiRoute(
  async ({ sessionUser }) => {
    if (!sessionUser?.id) {
      throw badRequest("Missing session user.");
    }

    try {
      const result = await executePrivacyDeletion(sessionUser.id, sessionUser.id);
      return apiOk({ requestId: result.id, deleted: true });
    } catch (error) {
      if (error instanceof Error && error.message === "PRIVACY_DELETION_CURRENT") {
        const current = error.cause as string[];
        throw badRequest(
          `You still have: ${current.join("; ")}. Please finish or cancel this first, or email shruti@shrutiturner.co.uk and we'll help.`,
          { current }
        );
      }
      if (error instanceof Error && error.message === "PRIVACY_DELETION_BLOCKED") {
        throw badRequest(
          error.cause === "Active legal hold"
            ? "Your deletion request is paused, because we need to keep your information for a legal reason. Please email shruti@shrutiturner.co.uk if you have any questions."
            : "We can't delete your account automatically at the moment. Please email shruti@shrutiturner.co.uk and we'll help."
        );
      }
      throw error;
    }
  },
  { auth: "user" }
);
