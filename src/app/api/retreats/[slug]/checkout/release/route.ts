import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { releaseCancelledCheckout } from "@/lib/retreats/checkout-release";

/** The checkout page calls this when someone comes back from Stripe without paying. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { hold?: unknown } | null;
  if (typeof body?.hold !== "string") {
    return NextResponse.json({ message: "Invalid request body." }, { status: 400 });
  }
  try {
    const released = await releaseCancelledCheckout(body.hold);
    // Expire now, not in the background, so the buyer's next page shows the place as free.
    if (released) revalidateTag("retreats-public", { expire: 0 });
    return NextResponse.json({ released });
  } catch (error) {
    console.error("Failed to release a cancelled checkout", error);
    return NextResponse.json({ released: false }, { status: 502 });
  }
}
