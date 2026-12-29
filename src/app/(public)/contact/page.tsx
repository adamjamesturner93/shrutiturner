import { listOperationalRetreats } from "@/lib/retreats/service";
import { Suspense } from "react";
import type { Metadata } from "next";
import { ContactPage } from "@/views/contact";
import { buildSeoMetadata } from "@/lib/content/metadata";

const CONTACT_SOCIAL_IMAGE = "https://shrutiturner.co.uk/social/about";

export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: "Contact Shruti Turner | Movement & Fitness Coaching",
    absoluteTitle: true,
    description:
      "Get in touch with Shruti Turner about coaching, workshops, retreats, accessibility, collaborations or general movement and fitness enquiries.",
    canonicalUrl: "https://shrutiturner.co.uk/contact",
    openGraphTitle: "Get in touch | Shruti Turner",
    openGraphDescription:
      "Questions about coaching, workshops, retreats or something else? Send Shruti a message.",
    image: CONTACT_SOCIAL_IMAGE,
    imageAlt: "Shruti Turner outdoors",
    keywords: [
      "contact Shruti Turner",
      "movement coaching",
      "fitness coaching",
      "workshops",
      "retreats",
    ],
  });
}

type Props = { searchParams: Promise<{ retreat?: string; topic?: string }> };
export default function Page(props: Props) {
  return (
    <Suspense>
      <ContactForm {...props} />
    </Suspense>
  );
}
async function ContactForm({ searchParams }: Props) {
  const { retreat, topic } = await searchParams;
  const event =
    typeof retreat === "string" && retreat.trim() && retreat.length <= 180
      ? (await listOperationalRetreats().catch(() => [])).find(
          (item) => item.slug === retreat || item.title === retreat
        )
      : undefined;
  return (
    <ContactPage
      retreat={event?.title}
      topic={topic === "accessibility" ? "accessibility" : undefined}
    />
  );
}
