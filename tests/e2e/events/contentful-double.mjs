// Answers Contentful requests inside the test server: one venue, and nothing else published.
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input, "http://localhost");
  if (!url.hostname.endsWith("contentful.com")) return realFetch(input, init);
  const venue = {
    sys: { id: "test-venue" },
    fields: {
      slug: "powis-house-test",
      name: "Powis House",
      displayLocation: "Powis House, Stirling",
    },
  };
  const items = url.searchParams.get("content_type") === "retreatVenue" ? [venue] : [];
  return Promise.resolve(Response.json({ items, total: items.length, skip: 0, limit: 100 }));
};
