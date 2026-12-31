import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { createRetreatBalanceCheckout } from "@/lib/retreats/service";

type BalanceBody = {
  token?: unknown;
};

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as BalanceBody;
  const session = await auth();

  try {
    const result = await createRetreatBalanceCheckout({
      bookingId: id,
      userId: session?.user?.id || null,
      token: typeof body.token === "string" ? body.token : null,
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof Error && error.message === "NOT_FOUND") {
      return NextResponse.json({ message: "Booking not found." }, { status: 404 });
    }
    if (error instanceof Error && error.message === "FORBIDDEN") {
      return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    }
    if (error instanceof Error && error.message === "RETREAT_CANCELLED") {
      return NextResponse.json(
        { message: "This event has been cancelled, so there’s nothing to pay." },
        { status: 409 }
      );
    }
    if (error instanceof Error && error.message === "BALANCE_NOT_DUE") {
      return NextResponse.json(
        { message: "There is no balance due for this booking." },
        { status: 400 }
      );
    }
    if (error instanceof Error && error.message === "BALANCE_PAYMENT_PROCESSING") {
      return NextResponse.json(
        { message: "We’ve received a payment and are confirming it. Please don’t pay again." },
        { status: 409 }
      );
    }
    if (error instanceof Error && error.message === "DISPUTE_HOLD") {
      return NextResponse.json(
        {
          message:
            "This balance payment is temporarily blocked while an open payment dispute is under review.",
        },
        { status: 409 }
      );
    }
    if (error instanceof Error && error.message === "ORIGINAL_ACCEPTANCE_EVIDENCE_MISSING") {
      return NextResponse.json(
        {
          code: "ORIGINAL_ACCEPTANCE_EVIDENCE_MISSING",
          message:
            "We could not verify the agreement records from the original booking. Contact Shruti before making this payment.",
        },
        { status: 409 }
      );
    }
    console.error("POST /api/retreats/bookings/[id]/balance-checkout failed", error);
    return NextResponse.json({ message: "Failed to start balance checkout." }, { status: 500 });
  }
}
