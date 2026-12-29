import "server-only";
import { listOperationalRetreats } from "./service";
import { stirlingDateId } from "./stirling";

/** The Stirling weekend's page while it is published and open for booking, otherwise null. */
export async function getOpenStirlingPath() {
  const retreats = await listOperationalRetreats().catch(() => []);
  const retreat = retreats.find((item) =>
    item.dates.some(
      (date) => date.id === stirlingDateId && date.bookingOpen !== false && date.availableSpaces > 0
    )
  );
  return retreat ? `/retreats/${retreat.slug}` : null;
}
