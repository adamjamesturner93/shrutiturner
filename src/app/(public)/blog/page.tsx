import type { Metadata } from "next";
import { JsonLd } from "@/components/json-ld";
import { BlogPage } from "@/views/blog";
import { buildSeoMetadata } from "@/lib/content/metadata";
import { getBlogPosts } from "@/lib/content";
import { createBlogSchema, createWebPageSchema } from "@/lib/seo/structured-data";

const BLOG_SOCIAL_IMAGE = "https://shrutiturner.co.uk/social/blog";

const TITLE = "Strength Training, Exercise & Yoga Blog | Shruti Turner";
const DESCRIPTION =
  "How do you know when to do a little more? I write about getting stronger, trying new things and adapting your training when life gets in the way.";

export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: TITLE,
    absoluteTitle: true,
    description: DESCRIPTION,
    canonicalUrl: "https://shrutiturner.co.uk/blog",
    image: BLOG_SOCIAL_IMAGE,
    imageAlt: "Shruti Turner strength training",
    keywords: [
      "movement blog",
      "strength training",
      "rehabilitation",
      "pain and recovery",
      "wellbeing",
    ],
  });
}

export default async function Page() {
  const posts = await getBlogPosts();
  return (
    <>
      <JsonLd
        data={[
          createWebPageSchema({
            name: "Blog",
            path: "/blog",
            type: "CollectionPage",
            description: DESCRIPTION,
          }),
          createBlogSchema({ posts }),
        ]}
      />
      <BlogPage posts={posts} />
    </>
  );
}
