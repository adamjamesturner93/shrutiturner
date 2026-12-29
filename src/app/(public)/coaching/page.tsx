import type { Metadata } from "next";
import { JsonLd } from "@/components/json-ld";
import { buildSeoMetadata } from "@/lib/content/metadata";
import { createServiceSchema, createWebPageSchema } from "@/lib/seo/structured-data";
import { getCoachingStories } from "@/lib/content/testimonials";
import { CoachingPage } from "@/views/coaching";

const COACHING_SOCIAL_IMAGE = "https://shrutiturner.co.uk/social/active";

const TITLE = "Online Personal Training & Strength Coaching | Shruti Turner";
const DESCRIPTION =
  "Tell me what you'd love to be able to do. We'll build a training programme around your goals, the time you have and the kind of support you'd find useful.";

export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: TITLE,
    absoluteTitle: true,
    description: DESCRIPTION,
    canonicalUrl: "https://shrutiturner.co.uk/coaching",
    image: COACHING_SOCIAL_IMAGE,
    imageAlt: "Shruti Turner coaching outdoors",
    keywords: [
      "online personal training",
      "movement coaching",
      "rehabilitation",
      "strength training",
      "personalised coaching",
    ],
  });
}

export default async function Page() {
  const testimonials = await getCoachingStories();
  return (
    <>
      <JsonLd
        data={[
          createWebPageSchema({
            name: "Online Personal Training & Strength Coaching",
            path: "/coaching",
            description: DESCRIPTION,
          }),
          createServiceSchema({
            name: "Shruti Turner Online Personal Training & Coaching",
            path: "/coaching",
            description:
              "Personalised training, guidance and coaching bringing together rehabilitation, fitness and wellbeing.",
            serviceType: "Personal training and wellbeing support",
          }),
        ]}
      />
      <CoachingPage testimonials={testimonials} />
    </>
  );
}
