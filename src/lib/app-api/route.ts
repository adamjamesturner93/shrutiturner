import "server-only";

import type { z } from "zod";
import { ApiError, badRequest, handleApiRoute, parseJsonBody } from "@/lib/api/route";
import { requireAppUser } from "@/lib/app-api/sessions";

/** Responses may hold a login or personal details, so nothing on the way may keep a copy. */
export function handleAppRoute(
  handler: (context: { request: Request; requestIp: string }) => Promise<Response>
) {
  const route = handleApiRoute(({ request, requestIp }) => handler({ request, requestIp }));
  return async (request: Request) => {
    const response = await route(request);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  };
}

/** For endpoints that need an app login. Website logins do not work here. */
export function handleAppUserRoute(
  handler: (context: {
    request: Request;
    user: Awaited<ReturnType<typeof requireAppUser>>;
  }) => Promise<Response>
) {
  return handleAppRoute(async ({ request }) =>
    handler({ request, user: await requireAppUser(request) })
  );
}

export async function parseAppBody<T extends z.ZodType>(request: Request, schema: T) {
  const body = await parseJsonBody<unknown>(request).catch((error) => {
    throw error instanceof ApiError ? badRequest(error.message) : error;
  });
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  throw badRequest("Some details are missing or not valid.", {
    fields: result.error.issues.map(({ path, message }) => ({ field: path.join("."), message })),
  });
}
