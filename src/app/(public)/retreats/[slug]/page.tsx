import { getApprovedTestimonials } from "@/lib/content/testimonials";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { RetreatClosedPage } from "@/views/retreat-closed";
import { RetreatDetailPage } from "@/views/retreat-detail";
import { getClosedRetreatBySlug, getOperationalRetreatBySlug } from "@/lib/retreats/service";
import { JsonLd } from "@/components/json-ld";
import { createRetreatEventSchemas } from "@/lib/seo/structured-data";
import RetreatDetailLoading from "./loading";

type RetreatPageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ date?: string }>;
};

export async function generateMetadata({ params }: RetreatPageProps): Promise<Metadata> {
  const { slug } = await params;
  const retreat = await getOperationalRetreatBySlug(slug);
  if (!retreat) {
    const closed = await getClosedRetreatBySlug(slug);
    return closed
      ? { title: { absolute: `${closed.title} | Shruti Turner` }, robots: { index: false } }
      : {};
  }

  return {
    title: { absolute: retreat.seoTitle || `${retreat.title} | Shruti Turner` },
    description: retreat.seoDescription || retreat.shortDescription,
    alternates: { canonical: `https://shrutiturner.co.uk/retreats/${retreat.slug}` },
    openGraph: {
      type: "website",
      url: `https://shrutiturner.co.uk/retreats/${retreat.slug}`,
      title: retreat.seoTitle || retreat.title,
      description: retreat.seoDescription || retreat.shortDescription,
      images: retreat.imageUrl
        ? [{ url: retreat.imageUrl, alt: retreat.imageAlt || retreat.title }]
        : undefined,
    },
    twitter: {
      card: "summary_large_image",
      title: retreat.seoTitle || retreat.title,
      description: retreat.seoDescription || retreat.shortDescription,
      images: retreat.imageUrl ? [retreat.imageUrl] : undefined,
    },
  };
}

export default function Page({ params, searchParams }: RetreatPageProps) {
  return (
    <Suspense fallback={<RetreatDetailLoading />}>
      <RetreatContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function RetreatContent({ params, searchParams }: RetreatPageProps) {
  const { slug } = await params;
  const { date } = await searchParams;
  const retreat = await getOperationalRetreatBySlug(slug);
  if (!retreat) {
    const closed = await getClosedRetreatBySlug(slug);
    if (!closed) notFound();
    return <RetreatClosedPage {...closed} />;
  }
  const testimonials = retreat.testimonialIds?.length
    ? await getApprovedTestimonials("retreats-workshops", retreat.testimonialIds)
    : await getApprovedTestimonials(
        retreat.eventPage || retreat.dates.some((item) => item.paymentCopy)
          ? "event-page"
          : "retreats-workshops"
      );
  return (
    <>
      <JsonLd data={createRetreatEventSchemas(retreat)} />
      <RetreatDetailPage
        key={`${slug}:${date || "default"}`}
        testimonials={testimonials}
        retreat={retreat}
        initialDateId={date}
      />
    </>
  );
}
