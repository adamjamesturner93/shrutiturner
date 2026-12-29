import { getRetreatOverviewTestimonials } from "@/lib/content/testimonials";
import type { Metadata } from "next";
import { cacheLife } from "next/cache";
import { buildSeoMetadata } from "@/lib/content/metadata";
import { RetreatsPage } from "@/views/retreats";
import { listOperationalRetreats } from "@/lib/retreats/service";
import { JsonLd } from "@/components/json-ld";
import { createRetreatItemListSchema, createWebPageSchema } from "@/lib/seo/structured-data";

const TITLE = "Yoga Retreats in Scotland & Online Workshops | Shruti Turner";
const DESCRIPTION =
  "Join me for a weekend near Stirling or an online workshop from home. See what's coming up, what we'll do together and how much it costs.";

export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: TITLE,
    absoluteTitle: true,
    description: DESCRIPTION,
    canonicalUrl: "https://shrutiturner.co.uk/retreats",
    imageAlt: "Shruti Turner strength training",
    keywords: ["yoga retreats Scotland", "Stirling retreat", "online yoga workshops"],
  });
}

// Reading the clock directly would leave visitors and search engines with the loading placeholder.
async function currentMinute() {
  "use cache";
  cacheLife({ stale: 30, revalidate: 60, expire: 300 });
  return Date.now();
}

export default async function Page() {
  const [retreats, now] = await Promise.all([listOperationalRetreats(), currentMinute()]);
  const selected = new Set(retreats.flatMap((event) => event.testimonialIds ?? []));
  const testimonials = (await getRetreatOverviewTestimonials()).sort(
    (a, b) => Number(selected.has(b.id)) - Number(selected.has(a.id))
  );
  return (
    <>
      <JsonLd
        data={[
          createWebPageSchema({
            name: "Yoga Retreats in Scotland & Online Workshops",
            path: "/retreats",
            description: DESCRIPTION,
            type: "CollectionPage",
          }),
          createRetreatItemListSchema(retreats),
        ]}
      />
      <RetreatsPage retreats={retreats} now={now} testimonials={testimonials} />
    </>
  );
}
