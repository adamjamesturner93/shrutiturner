import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { auth } from "@/lib/auth";
import { ApiError, badRequest } from "@/lib/api/errors";
import { isOwnerAdminRole, isStaffAdminRole } from "@/lib/authz/roles";

export * from "@/lib/api/errors";

type AuthPolicy = "public" | "user" | "staff_admin" | "owner_admin";

export type ApiSuccess<T> = {
  success: true;
  data: T;
};

export type ApiFailure = {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
};

export type RouteSessionUser = {
  id: string;
  email?: string | null;
  name?: string | null;
  role?: string | null;
};

export type RouteContext = {
  request: Request;
  requestId: string;
  requestIp: string;
  path: string;
  sessionUser: RouteSessionUser | null;
};

function getClientIp(request: Request) {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    return forwardedFor.split(",")[0]?.trim() || "";
  }
  return request.headers.get("x-real-ip") || "";
}

async function requirePolicyUser(policy: AuthPolicy): Promise<RouteSessionUser | null> {
  if (policy === "public") return null;

  const session = await auth();
  const user = session?.user;
  if (!user?.id) {
    throw new ApiError(401, "UNAUTHORIZED", "Unauthorized");
  }

  if (policy === "staff_admin" && !isStaffAdminRole(user.role)) {
    throw new ApiError(403, "FORBIDDEN", "Forbidden");
  }

  if (policy === "owner_admin" && !isOwnerAdminRole(user.role)) {
    throw new ApiError(403, "FORBIDDEN", "Forbidden");
  }

  return user;
}

function buildErrorResponse(
  error: unknown,
  context: Pick<RouteContext, "path" | "requestId" | "sessionUser">
) {
  if (error instanceof ApiError) {
    return NextResponse.json<ApiFailure>(
      {
        success: false,
        error: {
          code: error.code,
          message: error.message,
          details: error.details,
        },
      },
      { status: error.status }
    );
  }

  const message = error instanceof Error ? error.message : "Unexpected API failure";
  console.error("[api]", {
    path: context.path,
    requestId: context.requestId,
    userId: context.sessionUser?.id || null,
    error: message,
    stack: error instanceof Error ? error.stack : undefined,
  });

  return NextResponse.json<ApiFailure>(
    {
      success: false,
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Internal server error",
      },
    },
    { status: 500 }
  );
}

export function apiOk<T>(data: T, init?: ResponseInit) {
  return NextResponse.json<ApiSuccess<T>>({ success: true, data }, init);
}

export function apiCreated<T>(data: T, init?: ResponseInit) {
  return apiOk(data, { status: 201, ...init });
}

export async function parseJsonBody<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
}

/** Reads the body and checks it, answering with the first thing that needs correcting. */
export async function parseBody<T extends ZodType>(request: Request, schema: T) {
  const result = schema.safeParse(await parseJsonBody<unknown>(request));
  if (!result.success) throw badRequest(result.error.issues[0].message);
  return result.data;
}

export function handleApiRoute(
  handler: (context: RouteContext, handlerContext?: unknown) => Promise<Response>,
  options?: { auth?: AuthPolicy }
) {
  const policy = options?.auth || "public";

  return async function routeHandler(request: Request, handlerContext?: unknown) {
    const url = new URL(request.url);
    const requestId = request.headers.get("x-request-id") || randomUUID();
    let context: RouteContext = {
      request,
      requestId,
      requestIp: getClientIp(request),
      path: url.pathname,
      sessionUser: null,
    };

    try {
      context = {
        ...context,
        sessionUser: await requirePolicyUser(policy),
      };
      const response = await handler(context, handlerContext);
      response.headers.set("x-request-id", requestId);
      return response;
    } catch (error) {
      const response = buildErrorResponse(error, context);
      response.headers.set("x-request-id", requestId);
      return response;
    }
  };
}
