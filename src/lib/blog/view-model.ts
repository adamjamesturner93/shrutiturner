import type { AuthorProfileContent, BlogPostContent } from "@/lib/content/types";
import { resolveBlogPillar } from "@/lib/blog/listing";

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

/** Articles the editor linked to from this one, then published articles sharing its tags or topic. */
export function getRelatedPosts(post: BlogPostContent, posts: BlogPostContent[]) {
  const others = new Map(
    posts
      .filter((candidate) => candidate.id && candidate.title && candidate.id !== post.id)
      .map((candidate) => [candidate.id, candidate])
  );
  const linked = [
    ...post.content.matchAll(
      /\]\((?:https:\/\/(?:www\.)?shrutiturner\.co\.uk)?\/blog\/([a-z0-9-]+)/gi
    ),
  ].flatMap(([, id]) => others.get(id) ?? []);
  const tags = new Set(post.tags.map((tag) => tag.toLowerCase()));
  const pillar = resolveBlogPillar(post);
  const similar = [...others.values()]
    .map((candidate) => ({
      candidate,
      score:
        2 *
          new Set(candidate.tags.map((tag) => tag.toLowerCase()).filter((tag) => tags.has(tag)))
            .size +
        Number(resolveBlogPillar(candidate) === pillar),
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ candidate }) => candidate);
  return [...new Set([...linked, ...similar])].slice(0, 3);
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

const postCtas: Record<string, BlogPostContextualCta> = {
  "fitness-doesnt-reset-in-january": {
    title: "What would you like to build on?",
    body: "You don't need to wait for a particular Monday, month or year to start working towards something that matters to you. If you'd like some help working out where to begin, I'd love to hear from you.",
    label: "Explore coaching",
    href: "/coaching",
  },
  "why-are-we-afraid-of-cortisol": {
    title: "How much exercise is right for you?",
    body: "What you enjoy, what you're working towards and how well you're recovering are all useful parts of that conversation. We can work through them together.",
    label: "Explore coaching",
    href: "/coaching",
  },
  "cardio-vs-strength-training-which-is-better-for-your-health": {
    title: "How do you fit it all in?",
    body: "Between strength training, cardiovascular exercise, mobility and everything else we're encouraged to do, planning a week can start to feel like a full-time job. I can help you prioritise what matters to you.",
    label: "Explore personal coaching",
    href: "/coaching",
  },
  "collagen-supplements-useful-overhyped-or-both": {
    title: "Enjoy questioning the latest wellness claims?",
    body: "So do I. I share the research I'm reading and what I think it means for our everyday decisions in my newsletter.",
    label: "Join my newsletter",
    href: "/subscribe",
  },
  "slim-is-not-the-same-as-healthy": {
    title: "What would progress look like for you?",
    body: "Perhaps it's walking further, lifting more, feeling more energetic or enjoying exercise again. We can decide together what you want to work towards and how we'll recognise progress.",
    label: "Explore coaching",
    href: "/coaching",
  },
  "the-science-of-thanking-yourself": {
    title: "Fancy joining me for a practice?",
    body: "My workshops and retreats bring together movement, thoughtful conversation and some of the ideas I explore here, including the occasional invitation to thank yourself.",
    label: "Explore retreats & workshops",
    href: "/retreats",
  },
  "do-your-reps-need-to-look-identical": {
    title: "Have a question about your own training?",
    body: "These are exactly the sorts of conversations I enjoy having with my clients. Understanding what's happening during an exercise can be just as useful as knowing which exercise to do.",
    label: "Explore coaching",
    href: "/coaching",
  },
  "hypermobility-is-end-range-really-dangerous": {
    title: "What could you build within your own range?",
    body: "Living with hypermobility myself, I'm particularly interested in helping people understand their movement and develop strength in ways that are relevant to them.",
    label: "Explore coaching",
    href: "/coaching",
  },
  "good-form-is-personal-not-perfect": {
    title: "How does that movement feel for you?",
    body: "Two people can approach the same exercise differently. Part of my job is helping you find an approach that makes sense for your body and what you're trying to achieve.",
    label: "Explore coaching",
    href: "/coaching",
  },
  "why-generic-fitness-advice-doesnt-work-for-everyone": {
    title: "What would a programme written for you look like?",
    body: "Your goals, preferences, previous experiences and circumstances all influence how I'd approach your training. I'd love to hear a little more about them.",
    label: "Tell me about your goals",
    href: "/coaching/enquire",
  },
  "is-it-too-late-to-improve-my-bone-health": {
    title: "Thinking about your future self?",
    body: "Building strength can be a rewarding goal at any age. If you're wondering how to approach it, we can discuss where to start.",
    label: "Explore coaching",
    href: "/coaching",
  },
  "training-when-youre-tired-stressed-or-in-pain-what-actually-works": {
    title: "Why this matters so much to me.",
    body: "Much of my approach to coaching has been shaped by my own experiences of trying to balance exercise, health and the rest of my life.",
    label: "Read my story",
    href: "/about",
  },
  "what-is-my-body-trying-to-tell-me": {
    title: "Still trying to work out what you're listening for?",
    body: "Learning to recognise patterns in how you feel during and after exercise is something we can explore together.",
    label: "Explore coaching",
    href: "/coaching",
  },
  "pain-when-should-you-push-through-and-when-should-you-stop": {
    title: "Looking for somewhere to start?",
    body: "I've put together a practical guide to rebuilding strength whilst navigating chronic illness, pain or injury. It's my welcome gift when you join my newsletter.",
    label: "Get the guide",
    href: "/subscribe",
  },
};

export function getBlogPostContextualCta(
  post: BlogPostContent,
  stirlingPath?: string | null
): BlogPostContextualCta {
  const cta = chooseCta(post);
  // Retreat articles lead to the Stirling weekend while it can be booked, then to every event.
  return cta.href === "/retreats" && stirlingPath
    ? { ...cta, label: "Explore the Stirling retreat", href: stirlingPath }
    : cta;
}

function chooseCta(post: BlogPostContent): BlogPostContextualCta {
  if (post.contextualCta) return articleCtas[post.contextualCta];
  if (Object.hasOwn(postCtas, post.id)) return postCtas[post.id];
  return post.category === "wellbeing" ? articleCtas.newsletter : articleCtas.coaching;
}

/** The one invitation to show, unless the editor already wrote one into the article. */
export function getArticleInvitation(post: BlogPostContent, stirlingPath?: string | null) {
  const written =
    /\]\((?:https:\/\/(?:www\.)?shrutiturner\.co\.uk)?\/(?:coaching|subscribe|retreats)(?=[/?#)\s])/i;
  if (!post.contextualCta && written.test(post.content)) return null;
  return getBlogPostContextualCta(post, stirlingPath);
}
