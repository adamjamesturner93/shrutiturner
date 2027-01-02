import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { isMaintenanceOn, MAINTENANCE_COOKIE, maintenanceKey } from "@/lib/maintenance.mjs";

const RETRY_AFTER_SECONDS = "1800";
const MESSAGE = "We're doing some essential maintenance and will be back soon.";

/** Complete in itself, so it works whatever else is unavailable. */
const PAGE = `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Back soon | Shruti Turner</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#faf8f5;color:#2b2233;font:1.125rem/1.6 system-ui,sans-serif}
main{max-width:34rem;padding:2rem}
h1{font:400 2.5rem/1.2 Georgia,serif;margin:0 0 1rem}
a{color:inherit}
</style>
</head>
<body>
<main>
<h1>Back soon</h1>
<p>${MESSAGE} Nothing you've booked has changed.</p>
<p>If you need anything in the meantime, email <a href="mailto:shruti@shrutiturner.co.uk">shruti@shrutiturner.co.uk</a>.</p>
</main>
</body>
</html>`;

/** 503 tells Stripe, Postmark and other senders to try again later, and search engines to wait. */
function backSoon(request: Request) {
  const headers = { "Retry-After": RETRY_AFTER_SECONDS, "Cache-Control": "no-store" };
  return request.headers.get("accept")?.includes("text/html")
    ? new Response(PAGE, {
        status: 503,
        headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
      })
    : NextResponse.json(
        { success: false, message: MESSAGE, error: { code: "MAINTENANCE", message: MESSAGE } },
        { status: 503, headers }
      );
}

function keyMatches(given: string | null) {
  const key = maintenanceKey(process.env);
  return Boolean(
    key &&
    given &&
    given.length === key.length &&
    timingSafeEqual(Buffer.from(given), Buffer.from(key))
  );
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  if (!isMaintenanceOn(process.env)) return NextResponse.redirect(new URL("/", url));
  const key = url.searchParams.get("key");
  if (!keyMatches(key)) return backSoon(request);
  const response = NextResponse.redirect(new URL("/", url));
  response.cookies.set(MAINTENANCE_COOKIE, key as string, {
    httpOnly: true,
    secure: url.protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: 12 * 60 * 60,
  });
  return response;
}

export {
  backSoon as POST,
  backSoon as PUT,
  backSoon as PATCH,
  backSoon as DELETE,
  backSoon as OPTIONS,
};
