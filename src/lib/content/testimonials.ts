import "server-only";
import { getEntries } from "./contentful-client";
import {
  normalizeTestimonialPlacement,
  selectApprovedTestimonials,
  type TestimonialPlacement,
} from "./testimonial-policy";
import type { TestimonialContent } from "./types";

export async function getCoachingStories() {
  return newestFeatured(await getApprovedTestimonials("coaching"));
}

/** Up to three featured quotes in their usual order, coaching first, never dropping the newest. */
export function newestFeatured(quotes: TestimonialContent[]) {
  const isCoaching = (item: TestimonialContent) => item.approvedPlacements?.includes("coaching");
  const featured = quotes.filter((item) => item.featured);
  return [
    ...featured.filter(isCoaching).slice(-3),
    ...featured.filter((item) => !isCoaching(item)).slice(-3),
  ].slice(0, 3);
}

export async function getApprovedTestimonials(
  placement: TestimonialPlacement,
  ids?: string[]
): Promise<TestimonialContent[]> {
  if (ids && !ids.length) return [];
  const response = await getEntries<Record<string, unknown>>("testimonial", {
    limit: 1000,
    order: "sys.createdAt",
    ...(ids ? { "sys.id[in]": [...new Set(ids)].slice(0, 3).join(",") } : {}),
  }).catch(() => {
    console.warn("Contentful testimonials are unavailable; omitting optional quotes.");
    return null;
  });
  const quotes = (response?.items || []).map((item) => {
    const areas = item.fields.reviewAreas ?? item.fields.approvedPlacements;
    return {
      id: String(item.sys.id),
      quote: String(item.fields.quote || ""),
      authorName: String(item.fields.authorName || ""),
      contextLabel: String(item.fields.contextLabel || ""),
      featured: Boolean(item.fields.featured),
      approvedPlacements: Array.isArray(areas)
        ? areas.flatMap((value) => {
            const placement = normalizeTestimonialPlacement(value);
            return placement ? [placement] : [];
          })
        : [],
    };
  });
  const approved = selectApprovedTestimonials(quotes, placement, ids);
  if (placement !== "home" || ids) return approved;
  // Prioritise coaching stories on the homepage within the editor's featured selection.
  return approved.sort(
    (a, b) =>
      Number(b.approvedPlacements?.includes("coaching")) -
      Number(a.approvedPlacements?.includes("coaching"))
  );
}

export async function getRetreatOverviewTestimonials() {
  return getApprovedTestimonials("retreats-workshops");
}
