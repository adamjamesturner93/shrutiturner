import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Layout } from "@/components/layout";
import { Button } from "@/components/ui/button";

/** Shown in place of an event page once it can no longer be booked. */
export function RetreatClosedPage({ title, ended }: { title: string; ended: boolean }) {
  return (
    <Layout>
      <section className="mx-auto max-w-3xl px-6 py-24 text-center md:py-32">
        <p className="text-primary text-sm font-medium tracking-wide uppercase">
          {ended ? "This event has finished" : "Bookings are closed"}
        </p>
        <h1 className="mt-4 text-4xl text-balance">{title}</h1>
        <p className="text-muted-foreground mt-6 text-lg leading-relaxed">
          {ended
            ? "This one has been and gone, but there may be another you’d enjoy."
            : "This one isn’t taking new bookings, but there may be another you’d enjoy."}{" "}
          Join the mailing list to hear about new dates first.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Button asChild>
            <Link href="/retreats">
              See upcoming retreats and workshops
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/subscribe">Join the mailing list</Link>
          </Button>
        </div>
        <p className="text-muted-foreground mt-8 text-sm">
          Already booked?{" "}
          <Link className="text-foreground underline" href="/dashboard/retreats">
            View your booking
          </Link>
        </p>
      </section>
    </Layout>
  );
}
