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

const TITLE = "Online Personal Training, Strength Coaching & Yoga | Shruti Turner";
const DESCRIPTION =
  "Whether you'd like to get stronger, get back to exercise or enjoy a walking holiday, explore online coaching, yoga workshops and retreats with Shruti Turner.";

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
    title: TITLE,
    absoluteTitle: true,
    description: DESCRIPTION,
    canonicalUrl: "https://shrutiturner.co.uk/",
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
            name: "Online Personal Training, Strength Coaching & Yoga",
            path: "/",
            description: DESCRIPTION,
          }),
        ]}
      />
      <HomePage testimonials={homepageTestimonials} />
    </>
  );
}
