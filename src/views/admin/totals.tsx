import { AdminLayout } from "@/components/admin-layout";
import { AttendanceChecklist } from "@/components/admin/attendance-checklist";
import { AppPageHeader } from "@/components/app-surface";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { getTotals } from "@/lib/privacy/totals";

type Totals = Awaited<ReturnType<typeof getTotals>>;
type Condition = { key: string; label: string; people: number };

const day = (date: Date) =>
  date.toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "Europe/London" });
const showCount = (people: number | null, one: string, many: string) =>
  people === null ? `Fewer than 5 ${many}` : `${people} ${people === 1 ? one : many}`;

function Conditions({ conditions, asked = true }: { conditions: Condition[]; asked?: boolean }) {
  if (!asked)
    return <p className="text-muted-foreground text-sm">Health conditions weren&apos;t asked.</p>;
  if (!conditions.length)
    return <p className="text-muted-foreground text-sm">Health totals not shown.</p>;
  return (
    <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
      {conditions.map((condition) => (
        <li key={condition.key} className="flex justify-between gap-3 border-b py-1">
          <span>{condition.label}</span>
          <span className="font-medium">{condition.people}</span>
        </li>
      ))}
    </ul>
  );
}

function Recent({ recent }: Pick<Totals, "recent">) {
  if (!recent.length) return null;
  return (
    <Card>
      <CardHeader>
        <h2 className="text-xl">Did everyone come?</h2>
      </CardHeader>
      <CardContent className="space-y-6">
        <p className="text-muted-foreground text-sm">
          Untick anyone who had a place but didn&apos;t come. They won&apos;t be counted, and no
          private record is kept for them.
        </p>
        {recent.map((event) => (
          <section key={event.id} className="space-y-2">
            <h3 className="text-lg">{event.title}</h3>
            <p className="text-muted-foreground text-sm">
              Please check this before {day(event.checkBy)}.
            </p>
            <AttendanceChecklist title={event.title} guests={event.guests} />
          </section>
        ))}
      </CardContent>
    </Card>
  );
}

export function AdminTotals({ totals }: { totals: Totals }) {
  const { on, allTime, years, events, recent } = totals;
  return (
    <AdminLayout title="People supported">
      <div className="space-y-6">
        <AppPageHeader
          eyebrow="Totals"
          title="People supported"
          description="How many people you've supported, without names. These numbers are kept for good."
        />
        {on ? null : (
          <p className="bg-background rounded-lg border p-5" role="status">
            Totals aren&apos;t being saved yet.
          </p>
        )}
        <Recent recent={recent} />

        <Card>
          <CardHeader>
            <h2 className="text-xl">All time</h2>
          </CardHeader>
          <CardContent className="space-y-4">
            {allTime ? (
              <>
                <p className="text-2xl font-medium">
                  {showCount(allTime.people, "person", "people")}
                </p>
                <p className="text-muted-foreground text-sm">To the end of {allTime.toYear}.</p>
                <Conditions conditions={allTime.conditions} />
              </>
            ) : (
              <p className="text-muted-foreground text-sm">
                This starts in the second week of January, once a whole year has been counted.
              </p>
            )}
          </CardContent>
        </Card>

        {years.map(({ year, services }) => (
          <Card key={year}>
            <CardHeader>
              <h2 className="text-xl">{year}</h2>
            </CardHeader>
            <CardContent className="space-y-6">
              {services.map((service) => (
                <section key={service.service} className="space-y-2">
                  <h3 className="text-lg">
                    {service.name}: {showCount(service.people, "person", "people")}
                  </h3>
                  <Conditions conditions={service.conditions} asked={service.healthAsked} />
                </section>
              ))}
            </CardContent>
          </Card>
        ))}

        <Card>
          <CardHeader>
            <h2 className="text-xl">Events</h2>
          </CardHeader>
          <CardContent>
            {events.length ? (
              <ul className="divide-y">
                {events.map((event) => (
                  <li key={event.id} className="space-y-1 py-3">
                    <p className="font-medium">{event.title}</p>
                    <p className="text-muted-foreground text-sm">{day(event.startsAt)}</p>
                    <p className="text-sm">
                      {event.attended === null ? "Fewer than 5" : event.attended} attended
                      {event.fromLiveRoom ? ", from the live room" : ", from confirmed places"}
                      {!event.healthAsked
                        ? ". Health conditions weren't asked."
                        : event.withCondition === null
                          ? ". Health total not shown."
                          : `, ${event.withCondition} with a health condition.`}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">
                Each event is added a week after it ends.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="text-xl">Using these numbers</h2>
          </CardHeader>
          <CardContent>
            <ul className="list-disc space-y-2 pl-5 text-sm">
              <li>
                In marketing, use only the numbers on this page. Someone&apos;s story, words or
                photo needs their own separate permission.
              </li>
              <li>
                A health number is shown only when at least 5 people had the condition and at least
                5 didn&apos;t. That way it can&apos;t point to anyone.
              </li>
              <li>
                Only people who ticked the optional box are in the health numbers, so the real
                number may be higher.
              </li>
              <li>
                Someone who comes back after their records were deleted may be counted as new again.
              </li>
            </ul>
          </CardContent>
        </Card>
      </div>
    </AdminLayout>
  );
}
