import { SEED_GROUPS } from "../../contentful/seed/public-seed.ts";

// Answers Contentful requests inside the test server with the content in contentful/seed, so the
// website can be tested without a Contentful key. Load it with NODE_OPTIONS=--import.
const publishedAt = "2026-01-01T00:00:00Z";
const link = (type, slug) => ({ sys: { type: "Link", linkType: "Entry", id: `${type}-${slug}` } });
const entries = SEED_GROUPS.flatMap(({ contentType, entries: group }) =>
  group.map((fields, index) => ({
    type: contentType,
    sys: {
      id: `${contentType}-${fields.slug ?? index}`,
      createdAt: publishedAt,
      updatedAt: publishedAt,
      publishedAt,
    },
    fields: {
      ...fields,
      ...(fields.authorSlugs && {
        authors: fields.authorSlugs.map((slug) => link("authorProfile", slug)),
      }),
      ...(fields.activeLeadMagnetSlug && {
        activeLeadMagnet: link("leadMagnet", fields.activeLeadMagnetSlug),
      }),
      ...(fields.defaultInstructorProfileSlug && {
        defaultInstructorProfile: link("instructorProfile", fields.defaultInstructorProfileSlug),
      }),
    },
  }))
);
// Older articles that fill three blog pages, with one topic typed three ways and no reading time.
const topics = ["Fitness Tips", "fitness tips", " Fitness tips ", "One-off topic"];
for (let index = 1; index <= 8; index += 1) {
  const date = `2020-01-0${index}T00:00:00Z`;
  entries.push({
    type: "blogPost",
    sys: { id: `blogPost-archive-${index}`, createdAt: date, updatedAt: date, publishedAt: date },
    fields: {
      title: `Archive article ${index}`,
      slug: `archive-${index}`,
      coverImageUrl: "/images/shruti.jpeg",
      coverAlt: "Shruti Turner",
      excerpt: "An older article.",
      content: "## An older article\n\nStill useful.",
      authors: [link("authorProfile", "shruti-turner")],
      tags: topics[index - 1] ? [topics[index - 1]] : [],
      category: "fitness",
      publishedAt: date,
    },
  });
}
entries.push({
  type: "retreatVenue",
  sys: { id: "test-venue", createdAt: publishedAt, publishedAt },
  fields: {
    slug: "powis-house-test",
    name: "Powis House",
    displayLocation: "Powis House, Stirling",
    // Typed as it can arrive from an editor: an escaped newline rather than a line break.
    accessibilityNotes:
      "The movement space is on the ground floor.\\n\\nSome bedrooms are reached by stairs.",
  },
});

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input, "http://localhost");
  if (!/^(cdn|preview)\.contentful\.com$/.test(url.hostname)) return realFetch(input, init);
  const byId = url.pathname.match(/\/entries\/([^/]+)$/)?.[1];
  if (byId) {
    const entry = entries.find((item) => item.sys.id === byId);
    return Promise.resolve(Response.json(entry ?? {}, { status: entry ? 200 : 404 }));
  }
  const filters = [...url.searchParams].filter(([key]) => /^fields\.\w+$/.test(key));
  const items = url.pathname.endsWith("/entries")
    ? entries.filter(
        (item) =>
          item.type === url.searchParams.get("content_type") &&
          filters.every(([key, value]) => String(item.fields[key.slice(7)]) === value)
      )
    : [];
  return Promise.resolve(
    Response.json({
      items,
      total: items.length,
      skip: 0,
      limit: 100,
      includes: { Entry: entries, Asset: [] },
    })
  );
};
