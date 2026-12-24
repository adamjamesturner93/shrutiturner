import type { Metadata } from "next";
import { JsonLd } from "@/components/json-ld";
import { HomePage } from "@/views/home";
import { buildSeoMetadata } from "@/lib/content/metadata";
import {
  createOrganizationSchema,
  createWebPageSchema,
  createWebSiteSchema,
} from "@/lib/seo/structured-data";
import { getExistingPlatformUrl, isHoldingStage } from "@/lib/site-stage";
import { HoldingPage } from "@/views/holding-page";
import { getFeaturedTestimonials } from "@/lib/content";

const HOME_SOCIAL_IMAGE = "https://shrutiturner.co.uk/social/active";

export async function generateMetadata(): Promise<Metadata> {
  if (isHoldingStage()) {
    return buildSeoMetadata({
      title: "Something new is coming",
      description:
        "A new home for evidence-based coaching and resources is launching in early summer 2026.",
      canonicalUrl: "https://shrutiturner.co.uk",
    });
  }

  return buildSeoMetadata({
    title: "Personal Training, Strength Coaching & Yoga | Shruti Turner",
    absoluteTitle: true,
    description:
      "Personalised coaching, strength training and yoga with Shruti Turner. Build fitness, understand your body and discover what you're capable of.",
    canonicalUrl: "https://shrutiturner.co.uk/",
    openGraphTitle: "Personal Training, Strength Coaching & Yoga | Shruti Turner",
    openGraphDescription:
      "Personalised coaching, strength training and yoga with Shruti Turner. Build fitness, understand your body and discover what you're capable of.",
    image: HOME_SOCIAL_IMAGE,
    imageAlt: "Shruti Turner strength training",
    keywords: [
      "personal training",
      "movement coaching",
      "strength training",
      "rehabilitation",
      "fitness",
      "wellbeing",
      "personalised training",
    ],
  });
}

export default async function Page() {
  if (isHoldingStage()) {
    return (
      <>
        <JsonLd
          data={createWebPageSchema({
            name: "Shruti Turner",
            path: "/",
            description:
              "A new home for evidence-based coaching and resources is launching in early summer 2026.",
          })}
        />
        <HoldingPage existingPlatformUrl={getExistingPlatformUrl()} />
      </>
    );
  }

  const homepageTestimonials = await getFeaturedTestimonials();

  return (
    <>
      <JsonLd
        data={[
          createWebSiteSchema(),
          createOrganizationSchema(),
          createWebPageSchema({
            name: "Personal Training, Strength Coaching & Yoga",
            path: "/",
            description:
              "Personalised coaching, strength training and yoga with Shruti Turner. Build fitness, understand your body and discover what you're capable of.",
          }),
        ]}
      />
      <HomePage testimonials={homepageTestimonials} />
    </>
  );
}
