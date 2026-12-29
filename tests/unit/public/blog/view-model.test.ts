import { describe, expect, it } from "vitest";
import { blogAuthors, blogPosts } from "@/data/blog-data";
import {
  formatAuthorList,
  getArticleInvitation,
  getBlogPostContextualCta,
  getAuthorLabel,
  getPostAuthors,
  getRelatedPosts,
} from "@/lib/blog/view-model";

describe("blog view model helpers", () => {
  it.each([
    ["why-are-we-afraid-of-cortisol", "/coaching"],
    ["the-science-of-thanking-yourself", "/retreats"],
    ["do-your-reps-need-to-look-identical", "/coaching"],
    ["is-it-too-late-to-improve-my-bone-health", "/coaching"],
    ["good-form-is-personal-not-perfect", "/coaching"],
    ["why-generic-fitness-advice-doesnt-work-for-everyone", "/coaching/enquire"],
    ["collagen-supplements-useful-overhyped-or-both", "/subscribe"],
    ["training-when-youre-tired-stressed-or-in-pain-what-actually-works", "/about"],
    ["fitness-doesnt-reset-in-january", "/coaching"],
    ["what-is-my-body-trying-to-tell-me", "/coaching"],
    ["pain-when-should-you-push-through-and-when-should-you-stop", "/subscribe"],
    ["cardio-vs-strength-training-which-is-better-for-your-health", "/coaching"],
    ["hypermobility-is-end-range-really-dangerous", "/coaching"],
    ["slim-is-not-the-same-as-healthy", "/coaching"],
  ])("links %s to %s unless the editor overrides it", (id, href) => {
    const post = { ...blogPosts[0]!, id, category: "wellbeing" as const };
    expect(getBlogPostContextualCta(post).href).toBe(href);
    expect(getBlogPostContextualCta({ ...post, contextualCta: "newsletter" }).href).toBe(
      "/subscribe"
    );
  });
  const guestAuthor = {
    id: "guest-author",
    slug: "guest-author",
    name: "Guest Author",
    bio: "Guest biography",
  };

  it("returns existing author objects when present", () => {
    const authors = getPostAuthors(blogPosts[0]!);
    expect(authors).toEqual(blogPosts[0]!.authors);
  });

  it("falls back to a single derived author when only author text exists", () => {
    const post = {
      ...blogPosts[0]!,
      authors: [],
      author: "Guest Name",
    };

    expect(getPostAuthors(post)).toEqual([
      {
        id: "Guest Name",
        slug: "guest-name",
        name: "Guest Name",
        bio: "",
      },
    ]);
  });

  it("builds compact list labels for multi-author cards", () => {
    const multiAuthorPost = {
      ...blogPosts[0]!,
      authors: [blogAuthors[0]!, guestAuthor],
    };

    expect(getAuthorLabel(multiAuthorPost)).toBe("Shruti Turner + 1");
  });

  it("formats author bylines for article pages", () => {
    expect(formatAuthorList(blogPosts[0]!)).toBe("Shruti Turner");

    const post = {
      ...blogPosts[0]!,
      authors: [blogAuthors[0]!, guestAuthor],
    };
    expect(formatAuthorList(post)).toBe("Shruti Turner and Guest Author");
  });

  it("formats three author bylines without an Oxford comma", () => {
    const post = {
      ...blogPosts[0]!,
      authors: [
        blogAuthors[0]!,
        guestAuthor,
        { ...guestAuthor, id: "second-guest", slug: "second-guest", name: "Second Guest" },
      ],
    };

    expect(formatAuthorList(post)).toBe("Shruti Turner, Guest Author and Second Guest");
  });

  it("finds related posts by shared tags and excludes the current post", () => {
    const related = getRelatedPosts(blogPosts[0]!, blogPosts);
    expect(related).toHaveLength(3);
    expect(related.map((post) => post.id)).not.toContain(blogPosts[0]!.id);
    expect(related.every((post) => post.tags.some((tag) => blogPosts[0]!.tags.includes(tag)))).toBe(
      true
    );
  });

  it("puts articles the editor linked first, then the closest matches, without repeats", () => {
    const make = (id: string, tags: string[], content = "") => ({
      ...blogPosts[0]!,
      id,
      title: id,
      tags,
      content,
      category: "fitness" as const,
    });
    const current = make(
      "current",
      ["Strength", "Yoga"],
      "[a](/blog/linked) [b](https://shrutiturner.co.uk/blog/linked) [c](/blog/deleted) [d](/blog/current)"
    );
    const close = make("close", ["strength", "yoga"]);
    const other = { ...make("other", ["Sleep"]), category: "wellbeing" as const };
    const posts = [current, make("loose", ["Yoga"]), close, close, other];
    const linked = { ...make("linked", []), category: "wellbeing" as const };
    expect(getRelatedPosts(current, [...posts, linked]).map((post) => post.id)).toEqual([
      "linked",
      "close",
      "loose",
    ]);
    expect(getRelatedPosts(current, [current, other])).toEqual([]);
  });

  it("sends retreat articles to Stirling only while it is open", () => {
    const post = { ...blogPosts[0]!, contextualCta: "workshop" as const };
    expect(getArticleInvitation(post, "/retreats/stirling")).toMatchObject({
      label: "Explore the Stirling retreat",
      href: "/retreats/stirling",
    });
    expect(getArticleInvitation(post, null)?.href).toBe("/retreats");
    expect(
      getArticleInvitation({ ...post, contextualCta: "coaching" }, "/retreats/stirling")?.href
    ).toBe("/coaching");
  });

  it("does not add an invitation when the editor already wrote one", () => {
    const post = { ...blogPosts[0]!, content: "[Work with me](/coaching/enquire)" };
    expect(getArticleInvitation(post)).toBeNull();
    expect(getArticleInvitation({ ...post, contextualCta: "newsletter" })?.href).toBe("/subscribe");
    expect(getArticleInvitation({ ...post, content: "[More](/blog/other)" })).not.toBeNull();
  });

  it("selects contextual article CTAs from post topics", () => {
    expect(getBlogPostContextualCta(blogPosts[0]!).href).toBe("/coaching");
    expect(getBlogPostContextualCta(blogPosts[0]!).label).toBe("Explore personal coaching");
    const post = { ...blogPosts[1]!, category: "wellbeing" as const };
    expect(getBlogPostContextualCta(post).href).toBe("/subscribe");
    expect(getBlogPostContextualCta({ ...post, contextualCta: "workshop" }).href).toBe("/retreats");
    expect(getBlogPostContextualCta({ ...post, contextualCta: "coaching" }).href).toBe("/coaching");
  });
});

it("preserves edited author profile fields from Contentful", () => {
  const author = {
    ...blogAuthors[0]!,
    name: "Dr Shruti Turner",
    bio: "Updated biography",
    role: "Updated role",
  };
  expect(getPostAuthors({ ...blogPosts[0]!, authors: [author] })).toEqual([author]);
});
