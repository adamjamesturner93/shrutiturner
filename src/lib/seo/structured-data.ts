import { buildAbsoluteUrl } from "@/lib/app-url";
import { getPostAuthors } from "@/lib/blog/view-model";
import type {
  BlogPostContent,
  ClassDefinitionContent,
  FaqItemContent,
  RetreatCombinedContent,
} from "@/lib/content/types";
import type { JsonLdData } from "@/components/json-ld";
import { getRetreatStartingPrice } from "@/lib/retreats/presentation";

const ORGANIZATION_NAME = "Shruti Turner";

export function createOrganizationSchema(): JsonLdData {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: ORGANIZATION_NAME,
    url: buildAbsoluteUrl("/"),
    logo: buildAbsoluteUrl("/logos/logo-colour-icon-only.svg"),
  };
}

export function createWebSiteSchema(): JsonLdData {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: ORGANIZATION_NAME,
    url: buildAbsoluteUrl("/"),
    publisher: {
      "@type": "Organization",
      name: ORGANIZATION_NAME,
    },
  };
}

export function createWebPageSchema(input: {
  name: string;
  path: string;
  description?: string;
  type?: "WebPage" | "AboutPage" | "CollectionPage";
}): JsonLdData {
  return {
    "@context": "https://schema.org",
    "@type": input.type || "WebPage",
    name: input.name,
    description: input.description,
    url: buildAbsoluteUrl(input.path),
    isPartOf: {
      "@type": "WebSite",
      name: ORGANIZATION_NAME,
      url: buildAbsoluteUrl("/"),
    },
  };
}

export function createPersonSchema(): JsonLdData {
  return {
    "@context": "https://schema.org",
    "@type": "Person",
    name: "Shruti Turner",
    url: buildAbsoluteUrl("/about"),
    jobTitle: "Personal Trainer and Movement Coach",
    worksFor: {
      "@type": "Organization",
      name: ORGANIZATION_NAME,
    },
    sameAs: ["https://instagram.com/shrutiturner"],
  };
}

export function createServiceSchema(input: {
  name: string;
  path: string;
  description: string;
  serviceType: string;
}): JsonLdData {
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: input.name,
    description: input.description,
    serviceType: input.serviceType,
    url: buildAbsoluteUrl(input.path),
    provider: {
      "@type": "Person",
      name: "Shruti Turner",
      url: buildAbsoluteUrl("/about"),
    },
    areaServed: "United Kingdom",
    availableChannel: {
      "@type": "ServiceChannel",
      serviceUrl: buildAbsoluteUrl(input.path),
      serviceLocation: {
        "@type": "VirtualLocation",
        url: buildAbsoluteUrl(input.path),
      },
    },
  };
}

export function createClassesItemListSchema(classes: ClassDefinitionContent[]): JsonLdData {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Move Well Classes",
    itemListElement: classes.map((classDefinition, index) => ({
      "@type": "ListItem",
      position: index + 1,
      url: buildAbsoluteUrl(`/classes/${classDefinition.slug}`),
      name: classDefinition.name,
    })),
  };
}

export function createClassCourseSchema(classDefinition: ClassDefinitionContent): JsonLdData {
  return {
    "@context": "https://schema.org",
    "@type": "Course",
    name: classDefinition.name,
    description: classDefinition.shortDescription,
    url: buildAbsoluteUrl(`/classes/${classDefinition.slug}`),
    provider: {
      "@type": "Organization",
      name: ORGANIZATION_NAME,
      sameAs: buildAbsoluteUrl("/"),
    },
    courseMode: "online",
    educationalLevel: classDefinition.level,
  };
}

export function createBlogSchema(input: {
  posts: Array<{ id: string; title: string; excerpt: string; date: string }>;
}): JsonLdData {
  return {
    "@context": "https://schema.org",
    "@type": "Blog",
    name: "Shruti Turner Blog",
    url: buildAbsoluteUrl("/blog"),
    blogPost: input.posts.slice(0, 20).map((post) => ({
      "@type": "BlogPosting",
      headline: post.title,
      description: post.excerpt,
      datePublished: post.date,
      url: buildAbsoluteUrl(`/blog/${post.id}`),
    })),
  };
}

export function createArticleSchema(post: BlogPostContent): JsonLdData {
  const url = buildAbsoluteUrl(`/blog/${post.id}`);
  const authors = getPostAuthors(post).map((author) => ({
    "@type": "Person",
    name: author.name,
    url:
      author.slug === "shruti-turner" ? buildAbsoluteUrl("/about") : author.websiteUrl || undefined,
    jobTitle: author.role || undefined,
  }));
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: post.title,
    description: post.excerpt,
    image: post.coverImage,
    author: authors.length === 1 ? authors[0] : authors,
    datePublished: post.date,
    dateModified: post.updatedAt,
    publisher: {
      "@type": "Organization",
      name: ORGANIZATION_NAME,
      url: buildAbsoluteUrl("/"),
    },
    mainEntityOfPage: { "@type": "WebPage", "@id": url },
  };
}

function createRetreatDateEventSchema(
  retreat: RetreatCombinedContent,
  retreatDate: RetreatCombinedContent["dates"][number]
): JsonLdData {
  const isOnline =
    retreatDate.retreatType === "online" ||
    retreatDate.eventKind === "online_workshop" ||
    retreat.deliveryMode === "online_live" ||
    retreat.deliveryMode === "online_on_demand";
  const availableRooms = retreatDate.roomOptions.filter(
    (room) => room.availableSpots > 0 && !room.isWaitlistOnly
  );
  const canBook =
    retreatDate.bookingOpen !== false &&
    retreatDate.availableSpaces > 0 &&
    availableRooms.length > 0;
  // The same "from" price that visitors see on the page.
  const lowestPrice = retreatDate.roomOptions.length
    ? getRetreatStartingPrice(retreatDate, retreat.normalPrice * 100).lowestPricePence / 100
    : null;
  const venue = retreatDate.venue || retreat.venue;
  const url = buildAbsoluteUrl(
    `/retreats/${retreat.slug}?date=${encodeURIComponent(retreatDate.id)}`
  );
  const address =
    venue?.addressLine1 || venue?.postcode
      ? {
          "@type": "PostalAddress",
          streetAddress:
            [venue.addressLine1, venue.addressLine2].filter(Boolean).join(", ") || undefined,
          addressLocality: venue.townOrCity,
          addressRegion: venue.region,
          postalCode: venue.postcode,
          addressCountry: venue.country,
        }
      : venue?.address || retreatDate.location || retreat.location;

  return {
    "@context": "https://schema.org",
    "@type": "Event",
    name: retreat.title,
    description: retreat.shortDescription,
    url,
    image: retreat.imageUrl?.startsWith("/")
      ? buildAbsoluteUrl(retreat.imageUrl)
      : retreat.imageUrl || undefined,
    eventAttendanceMode: isOnline
      ? "https://schema.org/OnlineEventAttendanceMode"
      : "https://schema.org/OfflineEventAttendanceMode",
    eventStatus: "https://schema.org/EventScheduled",
    startDate: retreatDate.startDate,
    endDate: retreatDate.endDate,
    location: isOnline
      ? {
          "@type": "VirtualLocation",
          url,
        }
      : {
          "@type": "Place",
          name:
            retreatDate.venueName ||
            venue?.name ||
            retreat.venueName ||
            retreatDate.location ||
            retreat.location,
          address,
        },
    offers:
      lowestPrice !== null
        ? {
            "@type": "Offer",
            url,
            price: lowestPrice.toFixed(2),
            priceCurrency: retreat.currency,
            availability: canBook ? "https://schema.org/InStock" : "https://schema.org/SoldOut",
          }
        : undefined,
    organizer: {
      "@type": "Organization",
      name: ORGANIZATION_NAME,
      url: buildAbsoluteUrl("/"),
    },
  };
}

export function createRetreatEventSchemas(retreat: RetreatCombinedContent): JsonLdData[] {
  return retreat.dates.map((retreatDate) => createRetreatDateEventSchema(retreat, retreatDate));
}

export function createRetreatEventSchema(retreat: RetreatCombinedContent): JsonLdData {
  const firstDate = retreat.dates[0];
  if (!firstDate) {
    return {
      "@context": "https://schema.org",
      "@type": "Event",
      name: retreat.title,
      description: retreat.shortDescription,
      url: buildAbsoluteUrl(`/retreats/${retreat.slug}`),
    };
  }
  return createRetreatDateEventSchema(retreat, firstDate);
}

export function createRetreatItemListSchema(retreats: RetreatCombinedContent[]): JsonLdData {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Retreats and online workshops",
    itemListElement: retreats.map((retreat, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: retreat.title,
      url: buildAbsoluteUrl(`/retreats/${retreat.slug}`),
    })),
  };
}

export function createFaqPageSchema(faqs: FaqItemContent[]): JsonLdData {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((faq) => ({
      "@type": "Question",
      name: faq.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: faq.answer,
      },
    })),
  };
}

export function createBreadcrumbListSchema(
  items: Array<{ name: string; path: string }>
): JsonLdData {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: buildAbsoluteUrl(item.path),
    })),
  };
}
