import { NextResponse, type NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import { isStaffAdminRole } from "@/lib/authz/roles";
import { env } from "@/lib/env";

/**
 * Sends logged-out visitors to the login page before a private page loads. This only saves them a
 * wait: every page and API route still checks for itself who may see its information.
 */
export async function proxy(request: NextRequest) {
  const read = (secureCookie: boolean) =>
    getToken({ req: request, secret: env.AUTH_SECRET, secureCookie });
  // The cookie has one name on https and another on http. Trying both means this can't disagree
  // with the login page, which would send people back and forth between the two.
  const token = (await read(true)) || (await read(false));
  const { pathname, search } = request.nextUrl;

  if (!token) {
    const login = new URL("/login", request.url);
    login.searchParams.set("redirect", `${pathname}${search}`);
    return NextResponse.redirect(login);
  }
  if (/^\/admin(\/|$)/.test(pathname) && !isStaffAdminRole(String(token.role || "")))
    return NextResponse.redirect(new URL("/dashboard", request.url));
  return NextResponse.next();
}

// Pages fetched ahead of a click are left alone. Otherwise the browser could remember the redirect,
// and follow it after someone has logged in.
export const config = {
  matcher: [
    { source: "/admin/:path*", missing: [{ type: "header", key: "next-router-prefetch" }] },
    { source: "/dashboard/:path*", missing: [{ type: "header", key: "next-router-prefetch" }] },
    { source: "/account/:path*", missing: [{ type: "header", key: "next-router-prefetch" }] },
  ],
};
