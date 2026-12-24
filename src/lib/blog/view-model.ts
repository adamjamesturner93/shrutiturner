import type { AuthorProfileContent, BlogPostContent } from "@/lib/content/types";

export type BlogPostContextualCta = {
  title: string;
  body: string;
  href: string;
  label: string;
};

export function getPostAuthors(post: BlogPostContent): AuthorProfileContent[] {
  if (post.authors.length > 0) return post.authors;
  if (post.author) {
    return [
      {
        id: post.author,
        slug: post.author.toLowerCase().replace(/\s+/g, "-"),
        name: post.author,
        bio: "",
      },
    ];
  }
  return [];
}

export function getAuthorLabel(post: BlogPostContent) {
  const authors = getPostAuthors(post);
  if (authors.length === 0) return "Shruti Turner";
  if (authors.length === 1) return authors[0]?.name || "Shruti Turner";
  return `${authors[0]?.name || "Shruti Turner"} + ${authors.length - 1}`;
}

export function formatAuthorList(post: BlogPostContent) {
  const authors = getPostAuthors(post).map((author) => author.name);
  if (authors.length <= 1) return authors[0] || "Shruti Turner";
  if (authors.length === 2) return `${authors[0]} and ${authors[1]}`;
  return `${authors.slice(0, -1).join(", ")} and ${authors[authors.length - 1]}`;
}

export function getRelatedPosts(post: BlogPostContent, posts: BlogPostContent[]) {
  return posts
    .filter(
      (candidate) =>
        candidate.id !== post.id && candidate.tags.some((tag) => post.tags.includes(tag))
    )
    .slice(0, 3);
}

const articleCtas = {
  coaching: {
    title: "How does this apply to you?",
    body: "Understanding the research is one thing. Working out how to apply it to your own training can be a little more complicated.\n\nThat's something I can help you with.",
    label: "Explore personal coaching",
    href: "/coaching",
  },
  newsletter: {
    title: "Enjoyed going down that particular rabbit hole?",
    body: "I regularly share the research I'm reading, questions that come up in my coaching and some of my own experiences of trying to put it all into practice.",
    label: "Join my newsletter",
    href: "/subscribe",
  },
  workshop: {
    title: "Fancy exploring this a little further?",
    body: "My workshops and retreats bring together movement, science, philosophy and conversation, with plenty of opportunity to explore what these ideas mean to you.",
    label: "Explore retreats & workshops",
    href: "/retreats",
  },
} satisfies Record<string, BlogPostContextualCta>;

export function getBlogPostContextualCta(post: BlogPostContent): BlogPostContextualCta {
  return articleCtas[
    post.contextualCta ?? (post.category === "wellbeing" ? "newsletter" : "coaching")
  ];
}
