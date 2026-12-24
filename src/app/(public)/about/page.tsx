import type { Metadata } from "next";
import { buildSeoMetadata } from "@/lib/content/metadata";
import { AboutPage } from "@/views/about";

const ABOUT_SOCIAL_IMAGE = "https://shrutiturner.co.uk/social/about";

export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: "About Shruti Turner | Strength Coach, Yoga Teacher & Rehabilitation PhD",
    absoluteTitle: true,
    description:
      "Meet Shruti, a strength and conditioning coach and yoga teacher combining rehabilitation research, coaching and lived experience.",
    canonicalUrl: "https://shrutiturner.co.uk/about",
    openGraphTitle: "Meet Shruti Turner | Research, Coaching & Lived Experience",
    openGraphDescription:
      "Discover the research, coaching experience and lived experience behind Shruti Turner's approach to rehabilitation, fitness and wellbeing.",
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
