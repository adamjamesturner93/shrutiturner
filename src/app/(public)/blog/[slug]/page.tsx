import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { BlogPostPage } from "@/views/blog-post";
import { formatAuthorList, getArticleInvitation } from "@/lib/blog/view-model";
import { JsonLd } from "@/components/json-ld";
import { createArticleSchema } from "@/lib/seo/structured-data";
import { getOpenStirlingPath } from "@/lib/retreats/open-stirling";
import { getBlogPostBySlug, getBlogPostStaticParams, getBlogPosts } from "@/lib/content";
import { BlogPostPageLoading } from "@/components/public-loading";

export async function generateStaticParams() {
  return getBlogPostStaticParams();
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const post = await getBlogPostBySlug(slug);

  if (!post) {
    return { title: "Post Not Found" };
  }

  const title = (post.seoTitle || post.title).replace(/(?:\s*\|\s*Shruti Turner)+\s*$/i, "");
  const description = post.seoDescription || post.excerpt;
  const canonical = `https://shrutiturner.co.uk/blog/${post.id}`;

  return {
    title,
    description,
    keywords: post.tags,
    alternates: {
      canonical,
    },
    authors: [{ name: formatAuthorList(post) }],
    openGraph: {
      type: "article",
      title,
      description,
      url: canonical,
      publishedTime: post.date,
      modifiedTime: post.updatedAt,
      authors: [formatAuthorList(post)],
      tags: post.tags,
      images: [{ url: post.coverImage, alt: post.coverAlt }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [post.coverImage],
    },
  };
}

export default function Page({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={<BlogPostPageLoading />}>
      <BlogPostContent params={params} />
    </Suspense>
  );
}

async function BlogPostContent({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [post, posts] = await Promise.all([getBlogPostBySlug(slug), getBlogPosts()]);
  if (!post) notFound();

  // Only articles that invite readers to an event need to know which events are open.
  const stirlingPath =
    getArticleInvitation(post)?.href === "/retreats" ? await getOpenStirlingPath() : null;

  return (
    <>
      <JsonLd data={createArticleSchema(post)} />
      <BlogPostPage post={post} posts={posts} stirlingPath={stirlingPath} />
    </>
  );
}
