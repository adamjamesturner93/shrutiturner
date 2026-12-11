import { ApiError, handleApiRoute } from "@/lib/api/route";

export function retiredClassOffer(): never {
  throw new ApiError(
    410,
    "CLASS_OFFER_RETIRED",
    "Recurring classes and class memberships have ended."
  );
}

export const retiredMemberAction = handleApiRoute(retiredClassOffer, { auth: "user" });
export const retiredStaffAction = handleApiRoute(retiredClassOffer, { auth: "staff_admin" });
