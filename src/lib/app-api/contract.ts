import { z } from "zod";

/**
 * What the mobile app sends and receives. Installed apps cannot be updated at once, so within v1
 * only add to this: never rename, remove or change the meaning of a field.
 */
export const APP_THEMES = ["system", "light", "dark"] as const;
export const APP_ACCENTS = ["green", "plum", "rose", "copper"] as const;
export const APP_DATE_FORMATS = ["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"] as const;

export type AppUser = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
  timezone: string;
  dateFormat: (typeof APP_DATE_FORMATS)[number];
  preferences: {
    theme: (typeof APP_THEMES)[number];
    accent: (typeof APP_ACCENTS)[number];
  };
};

/** Apps older than this are asked to update. "0.0.0" accepts every version. */
export const APP_MINIMUM_VERSION = { android: "0.0.0", ios: "0.0.0" };

export function isIanaTimezone(value: string) {
  // Intl also accepts offsets such as "+01:00", which are not names.
  if (!/^[A-Za-z]/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .refine((value) => z.email().safeParse(value).success, "Must be an email address.");
const name = z.string().trim().min(1).max(80);
const hasAField = (value: object) => Object.values(value).some((field) => field !== undefined);

export const codeRequestSchema = z.strictObject({ email });

export const loginSchema = z.strictObject({
  email,
  // A code of the wrong shape is simply a wrong code, so it is not refused here.
  code: z.string().trim().max(20),
  platform: z.enum(["android", "ios"]),
  deviceName: z.string().trim().max(100).optional(),
  appVersion: z.string().trim().min(1).max(40),
});

export const profileSchema = z
  .strictObject({
    firstName: name,
    lastName: name,
    timezone: z.string().refine(isIanaTimezone, "Must be a timezone name such as Europe/London."),
    dateFormat: z.enum(APP_DATE_FORMATS),
  })
  .partial()
  .refine(hasAField, "Send at least one field.");

export const preferencesSchema = z
  .strictObject({ theme: z.enum(APP_THEMES), accent: z.enum(APP_ACCENTS) })
  .partial()
  .refine(hasAField, "Send at least one field.");
