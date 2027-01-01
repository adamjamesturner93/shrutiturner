import { describe, expect, it } from "vitest";
import { blogPosts } from "@/data/blog-data";
import {
  collectTags,
  getStartingArticles,
  filterAndSortPosts,
  paginatePosts,
  resolveBlogPillar,
  resolvePage,
  resolveSelectedPillar,
  resolveSelectedTag,
  resolveSort,
} from "@/lib/blog/listing";

describe("blog listing helpers", () => {
  it("keeps editorial order and skips missing and duplicate articles", () => {
    const first = { ...blogPosts[0]!, id: "do-your-reps-need-to-look-identical" };
    const last = { ...first, id: "the-science-of-thanking-yourself" };
    expect(getStartingArticles([last, first, first])).toEqual([first, last]);
  });
  const allTags = Array.from(new Set(blogPosts.flatMap((post) => post.tags))).sort();

  it("resolves a valid tag case-insensitively", () => {
    expect(resolveSelectedTag("strength training", allTags)).toBe("Strength Training");
  });

  it("offers a tag once however it was typed, and finds every article using it", () => {
    const posts = [["fitness tips", "Yoga"], ["Fitness Tips "], ["arthritis"]].map(
      (tags, index) => ({ ...blogPosts[0]!, id: String(index), tags })
    );
    const tags = collectTags(posts);
    expect(tags).toEqual(["arthritis", "fitness tips", "Yoga"]);
    for (const link of ["fitness tips", "Fitness Tips", "FITNESS TIPS "]) {
      const selected = resolveSelectedTag(link, tags);
      expect(filterAndSortPosts(posts, selected, "newest")).toHaveLength(2);
    }
  });

  it("reads the page and order from the address, ignoring anything unrecognised", () => {
    expect(["2", "1", "0", "-1", "2.5", "abc", "", null].map(resolvePage)).toEqual([
      2, 1, 1, 1, 1, 1, 1, 1,
    ]);
    expect(["oldest", "a-z", "newest", "x", null].map(resolveSort)).toEqual([
      "oldest",
      "a-z",
      "newest",
      "newest",
      "newest",
    ]);
  });

  it("falls back to all for an invalid tag", () => {
    expect(resolveSelectedTag("missing-tag", allTags)).toBe("all");
  });

  it("prefers the explicit editorial category and retains a fallback for older posts", () => {
    expect(resolveSelectedPillar("rehabilitation")).toBe("rehabilitation");
    expect(resolveSelectedPillar("missing")).toBe("all");
    expect(
      resolveBlogPillar(blogPosts.find((post) => post.id === "hypermobility-strength-training")!)
    ).toBe("rehabilitation");
    expect(
      resolveBlogPillar(blogPosts.find((post) => post.id === "building-training-capacity")!)
    ).toBe("fitness");
  });

  it("sorts posts newest first", () => {
    const posts = filterAndSortPosts(blogPosts, "all", "newest");
    expect(posts).toHaveLength(blogPosts.length);
    expect(new Date(posts[0].date).getTime()).toBeGreaterThanOrEqual(
      new Date(posts[1].date).getTime()
    );
  });

  it("sorts posts alphabetically", () => {
    const posts = filterAndSortPosts(blogPosts, "all", "a-z");
    expect(posts[0]?.title).toBe("Building Training Capacity When You Start From Zero");
  });

  it("filters posts by tag before sorting", () => {
    const posts = filterAndSortPosts(blogPosts, "Hypermobility", "newest");
    expect(posts).toHaveLength(1);
    expect(posts[0]?.id).toBe("hypermobility-strength-training");
  });

  it("filters posts by tag case-insensitively", () => {
    const posts = filterAndSortPosts(blogPosts, "hypermobility", "newest");
    expect(posts).toHaveLength(1);
    expect(posts[0]?.id).toBe("hypermobility-strength-training");
  });

  it("filters posts by primary pillar", () => {
    const posts = filterAndSortPosts(blogPosts, "all", "newest", "", "rehabilitation");
    expect(posts.length).toBeGreaterThan(0);
    expect(posts.every((post) => resolveBlogPillar(post) === "rehabilitation")).toBe(true);
  });

  it("searches posts by title, excerpt, content, or tag", () => {
    const posts = filterAndSortPosts(blogPosts, "all", "newest", "hypermobility");
    expect(posts.length).toBeGreaterThan(0);
    expect(
      posts.every((post) =>
        [post.title, post.excerpt, post.content, ...post.tags]
          .join(" ")
          .toLowerCase()
          .includes("hypermobility")
      )
    ).toBe(true);
  });

  it("paginates posts with a bounded current page", () => {
    const result = paginatePosts(blogPosts, 99, 2);
    expect(result.currentPage).toBe(result.totalPages);
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items.length).toBeLessThanOrEqual(2);
  });
});
