// Plain JavaScript, because next.config.mjs reads it before anything is compiled.

export const MAINTENANCE_COOKIE = "maintenance_check";

/** @param {Record<string, string | undefined>} env */
export const isMaintenanceOn = (env) => env.MAINTENANCE_MODE === "on";

/**
 * The key that lets Shruti and Adam past the page. Ignored if it's short or has other characters,
 * because rewrites read it as a pattern.
 * @param {Record<string, string | undefined>} env
 */
export const maintenanceKey = (env) =>
  /^[A-Za-z0-9]{24,}$/.test(env.MAINTENANCE_KEY || "") ? env.MAINTENANCE_KEY : undefined;

/**
 * Sends every request to the "back soon" answer: pages, bookings, daily jobs and webhooks. Done
 * with rewrites so that nothing at all changes, or runs, while maintenance mode is off.
 * @param {Record<string, string | undefined>} env
 */
export function maintenanceRewrites(env) {
  if (!isMaintenanceOn(env)) return [];
  const key = maintenanceKey(env);
  return [
    {
      source: "/:path((?!_next/|api/maintenance$).*)",
      ...(key
        ? {
            missing: [
              { type: /** @type {const} */ ("cookie"), key: MAINTENANCE_COOKIE, value: key },
            ],
          }
        : {}),
      destination: "/api/maintenance",
    },
  ];
}
