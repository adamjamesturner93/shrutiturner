import "server-only";
import { getEntries } from "./contentful-client";
import {
  normalizeTestimonialPlacement,
  selectApprovedTestimonials,
  type TestimonialPlacement,
} from "./testimonial-policy";
import type { TestimonialContent } from "./types";

// Approved lifting and coaching accounts from Megan W and Lesley R.
const coachingStories = ["2N8sDzfcG75CxwWOjIyEKC", "11wUcaeunvRhGaI3zyR5va"];
export function getCoachingStories() {
  return getApprovedTestimonials("coaching", coachingStories);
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
  const priority = (id: string) =>
    coachingStories.includes(id) ? coachingStories.indexOf(id) : coachingStories.length;
  return approved.sort((a, b) => priority(a.id) - priority(b.id));
}

export async function getRetreatOverviewTestimonials() {
  return getApprovedTestimonials("retreats-workshops");
}
