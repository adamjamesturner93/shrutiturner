import "server-only";

import { unauthorized } from "@/lib/api/route";
import {
  APP_ACCENTS,
  APP_DATE_FORMATS,
  APP_THEMES,
  isIanaTimezone,
  type AppUser,
} from "@/lib/app-api/contract";
import { db } from "@/lib/db";

function oneOf<T extends string>(allowed: readonly T[], value: string | undefined): T {
  return allowed.find((option) => option === value) ?? allowed[0];
}

/** Everything the app may know about a person. Never add health or other personal details here. */
export async function getAppUser(id: string): Promise<AppUser> {
  const user = await db.user.findFirst({
    where: { id, deletedAt: null },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      timezone: true,
      dateFormat: true,
      appPreference: { select: { theme: true, accent: true } },
    },
  });
  if (!user) throw unauthorized();

  const { appPreference, ...profile } = user;
  return {
    ...profile,
    // The website has accepted any text as a timezone.
    timezone: isIanaTimezone(user.timezone) ? user.timezone : "Europe/London",
    dateFormat: oneOf(APP_DATE_FORMATS, user.dateFormat),
    preferences: {
      theme: oneOf(APP_THEMES, appPreference?.theme),
      accent: oneOf(APP_ACCENTS, appPreference?.accent),
    },
  };
}

export async function updateAppPreferences(userId: string, input: Partial<AppUser["preferences"]>) {
  await db.appPreference.upsert({
    where: { userId },
    create: { userId, ...input },
    update: input,
  });
}
