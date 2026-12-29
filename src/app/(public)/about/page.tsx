import type { Metadata } from "next";
import { buildSeoMetadata } from "@/lib/content/metadata";
import { AboutPage } from "@/views/about";

const ABOUT_SOCIAL_IMAGE = "https://shrutiturner.co.uk/social/about";

const TITLE = "About Shruti Turner | Strength Coach & Yoga Teacher";
const DESCRIPTION =
  "Find out how my PhD in Rehabilitation, teaching yoga and living with inflammatory arthritis have shaped the way I coach.";

export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: TITLE,
    absoluteTitle: true,
    description: DESCRIPTION,
    canonicalUrl: "https://shrutiturner.co.uk/about",
    image: ABOUT_SOCIAL_IMAGE,
    imageAlt: "Shruti Turner outdoors in the mountains",
    keywords: [
      "Shruti Turner",
      "personal trainer",
      "rehabilitation research",
      "movement coaching",
      "yoga teacher",
    ],
  });
}

export default function Page() {
  return <AboutPage />;
}
