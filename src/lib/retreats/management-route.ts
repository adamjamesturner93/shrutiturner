import "server-only";
import { revalidatePath, revalidateTag } from "next/cache";
import { ZodError } from "zod";
import { badRequest, conflict, notFound } from "@/lib/api/route";

const invalid: Record<string, string> = {
  INVALID_PRICE: "Check the prices. Each one must be at least 30p.",
  INVALID_CLOSING_TIME: "Bookings must close before the event starts.",
  INVALID_DATES: "Choose a future start, and an end after it.",
  INVALID_MESSAGE: "Add a subject and a message.",
};
const refused: Record<string, string> = {
  EVENT_NOT_EDITABLE: "This event can no longer be changed.",
  PLACES_NOT_EDITABLE: "Places for this event are set elsewhere on this page.",
  CAPACITY_ABOVE_LIMIT: "That's more places than one event can have.",
  CAPACITY_BELOW_BOOKINGS: "More places than that are already booked or being paid for.",
  EARLY_BIRD_ABOVE_PRICE:
    "The new price must be higher than the early-bird price. Change the early-bird price first.",
  EVENT_CHANGED: "This event has changed since you opened the page. Reload it and try again.",
  DATES_UNCHANGED: "That's the date and time this event already has.",
  BEFORE_PAYMENT_DEADLINE:
    "This retreat's published payment deadline would fall after the new start. Choose a later date.",
  MESSAGE_NOT_AVAILABLE: "You can't message attendees of this event.",
  MESSAGE_ALREADY_SENT: "You've just sent this message.",
  NO_RECIPIENTS: "Nobody has booked yet, so there's nobody to message.",
};

/** Turns a refused change into something Shruti can act on. */
export function managementError(error: unknown) {
  if (error instanceof ZodError) return badRequest("Check the details and try again.");
  const code = error instanceof Error ? error.message : "";
  if (code === "NOT_FOUND") return notFound("Event not found.");
  if (invalid[code]) return badRequest(invalid[code]);
  if (refused[code]) return conflict(refused[code]);
  if (code.startsWith("DAILY_"))
    return conflict("The live room couldn't be updated, so nothing was changed. Try again.");
  return error;
}

export function refreshEventPages(id: string) {
  revalidatePath("/retreats");
  revalidatePath("/admin/retreats");
  revalidatePath(`/admin/retreats/${id}`);
  revalidatePath("/dashboard/retreats");
  revalidateTag("retreats-public", "max");
}
