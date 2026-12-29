import { updateAccount } from "@/lib/account/account-service";
import { ApiError, apiOk } from "@/lib/api/route";
import { profileSchema } from "@/lib/app-api/contract";
import { handleAppUserRoute, parseAppBody } from "@/lib/app-api/route";
import { getAppUser } from "@/lib/app-api/user";
import { executePrivacyDeletion } from "@/lib/privacy/service";

export const GET = handleAppUserRoute(async ({ user }) =>
  apiOk({ user: await getAppUser(user.id) })
);

export const PATCH = handleAppUserRoute(async ({ request, user }) => {
  await updateAccount(user.id, await parseAppBody(request, profileSchema));
  return apiOk({ user: await getAppUser(user.id) });
});

export const DELETE = handleAppUserRoute(async ({ user }) => {
  try {
    await executePrivacyDeletion(user.id, user.id);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "";
    if (reason === "ACTIVE_SUBSCRIPTION")
      throw new ApiError(
        409,
        "ACTIVE_SUBSCRIPTION",
        "You have a subscription that could still take a payment. Please cancel it and settle anything you owe before deleting your account."
      );
    if (reason === "PRIVACY_DELETION_BLOCKED")
      throw new ApiError(
        409,
        "DELETION_BLOCKED",
        "Your account cannot be deleted at the moment. Please contact us for help."
      );
    throw error;
  }
  return apiOk({ deleted: true });
});
