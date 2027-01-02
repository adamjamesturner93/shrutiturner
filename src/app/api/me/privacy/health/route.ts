import { apiOk, handleApiRoute } from "@/lib/api/route";
import { withdrawHealthConsent } from "@/lib/privacy/withdraw-consent";

/** Withdraws consent to use health information. */
export const DELETE = handleApiRoute(
  async ({ sessionUser }) => {
    await withdrawHealthConsent(sessionUser!.id);
    return apiOk({ withdrawn: true });
  },
  { auth: "user" }
);
