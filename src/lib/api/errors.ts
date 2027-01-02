/** Errors that handleApiRoute turns into an answer. Safe to throw from anywhere on the server. */
export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function badRequest(message: string, details?: unknown) {
  return new ApiError(400, "BAD_REQUEST", message, details);
}

export function unauthorized(message = "Unauthorized") {
  return new ApiError(401, "UNAUTHORIZED", message);
}

export function forbidden(message = "Forbidden") {
  return new ApiError(403, "FORBIDDEN", message);
}

export function tooManyRequests(message: string, details?: unknown) {
  return new ApiError(429, "TOO_MANY_REQUESTS", message, details);
}

export function notFound(message: string) {
  return new ApiError(404, "NOT_FOUND", message);
}

export function conflict(message: string, details?: unknown) {
  return new ApiError(409, "CONFLICT", message, details);
}

export function gone(message: string, details?: unknown) {
  return new ApiError(410, "GONE", message, details);
}

export function serviceUnavailable(message: string, details?: unknown) {
  return new ApiError(503, "SERVICE_UNAVAILABLE", message, details);
}

export function upstreamFailure(message: string, details?: unknown) {
  return new ApiError(502, "UPSTREAM_FAILURE", message, details);
}
