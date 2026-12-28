import { beforeEach, describe, expect, it, vi } from "vitest";

const notFoundMock = vi.fn();
const getBlogPostBySlugMock = vi.fn();
const getBlogPostStaticParamsMock = vi.fn();
const getBlogPostsMock = vi.fn();

vi.mock("next/navigation", () => ({
  notFound: notFoundMock,
}));

vi.mock("@/lib/content", () => ({
  getBlogPostBySlug: getBlogPostBySlugMock,
  getBlogPostStaticParams: getBlogPostStaticParamsMock,
  getBlogPosts: getBlogPostsMock,
}));

vi.mock("@/views/blog-post", () => ({
  BlogPostPage: ({ post }: { post: { title: string } }) => post.title,
}));

const page = await import("@/app/(public)/blog/[slug]/page");

describe("/blog/[slug] page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    notFoundMock.mockImplementation(() => {
      throw new Error("NEXT_NOT_FOUND");
    });
    getBlogPostsMock.mockResolvedValue([]);
    getBlogPostStaticParamsMock.mockResolvedValue([{ slug: "known-post" }]);
  });

  it("exposes static params for published blog posts", async () => {
    await expect(page.generateStaticParams()).resolves.toEqual([{ slug: "known-post" }]);
    expect(getBlogPostStaticParamsMock).toHaveBeenCalledTimes(1);
  });

  it("leaves branding to the public title template and preserves the canonical URL", async () => {
    getBlogPostBySlugMock.mockResolvedValue({
      id: "known-post",
      title: "Known post",
      seoTitle: "Article title | Shruti Turner",
      authors: [],
      tags: [],
    });
    const metadata = await page.generateMetadata({
      params: Promise.resolve({ slug: "known-post" }),
    });
    expect(metadata.title).toBe("Article title");
    expect(metadata.alternates?.canonical).toBe("https://shrutiturner.co.uk/blog/known-post");
  });

  it("calls notFound for unknown slugs", async () => {
    getBlogPostBySlugMock.mockResolvedValue(null);

    const result = page.default({
      params: Promise.resolve({ slug: "missing-post" }),
    });
    const content = result.props.children;
    await expect(content.type(content.props)).rejects.toThrow("NEXT_NOT_FOUND");

    expect(notFoundMock).toHaveBeenCalledTimes(1);
  });

  it("renders the blog post view for known slugs", async () => {
    getBlogPostBySlugMock.mockResolvedValue({
      id: "strength-training-chronic-illness",
      title: "Known post",
      excerpt: "",
      content: "",
      authors: [],
      date: "2026-02-15",
      tags: [],
      readTime: "5 min read",
      coverImage: "",
      coverAlt: "",
    });

    const suspense = page.default({
      params: Promise.resolve({ slug: "strength-training-chronic-illness" }),
    });
    const content = suspense.props.children;
    const result = await content.type(content.props);

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      props: {
        post: expect.objectContaining({
          id: "strength-training-chronic-illness",
          title: "Known post",
        }),
      },
    });
  });
});
