"use client";

import { Layout } from "../components/layout";
import type { BlogPostContent } from "@/lib/content/types";
import { useI18n } from "../lib/use-i18n";
import Link from "next/link";
import { Suspense, useEffect, useRef, useState, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, Search } from "lucide-react";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { Input } from "../components/ui/input";

import { NewsletterInline } from "../components/newsletter";
import { MarketingSection, SectionHeading } from "@/components/marketing/sections";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { ImageWithFallback } from "../components/figma/ImageWithFallback";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/components/ui/utils";
import { getAuthorLabel, getPostAuthors } from "@/lib/blog/view-model";
import {
  collectTags,
  filterAndSortPosts,
  getStartingArticles,
  paginatePosts,
  resolveBlogPillar,
  resolvePage,
  resolveSelectedPillar,
  resolveSelectedTag,
  resolveSort,
  type BlogPillar,
} from "@/lib/blog/listing";

interface BlogPageProps {
  posts?: BlogPostContent[];
}

const BLOG_PAGE_SIZE = 6;

/** Shows every article until the filters in the address are known, so the list can be prerendered. */
export function BlogPage({ posts }: BlogPageProps) {
  return (
    <Suspense fallback={<BlogListing posts={posts} searchParams={NO_FILTERS} />}>
      <FilteredBlogListing posts={posts} />
    </Suspense>
  );
}

const NO_FILTERS = new URLSearchParams();

function FilteredBlogListing({ posts }: BlogPageProps) {
  return <BlogListing posts={posts} searchParams={useSearchParams()} />;
}

function BlogListing({
  posts,
  searchParams,
}: BlogPageProps & { searchParams: Pick<URLSearchParams, "get" | "toString"> }) {
  const blogData = useMemo(() => posts ?? [], [posts]);
  // The page, order and filters live in the address, so Back, reload and shared links restore them.
  const sortBy = resolveSort(searchParams.get("sort"));
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const currentPage = resolvePage(searchParams.get("page"));
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const showResults = useRef(false);
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();

  // Get all unique tags
  const allTags = useMemo(() => collectTags(blogData), [blogData]);

  const selectedPillar = useMemo(
    () => resolveSelectedPillar(searchParams.get("pillar")),
    [searchParams]
  );

  const selectedTag = useMemo(() => {
    if (selectedPillar !== "all") return "all";
    return resolveSelectedTag(searchParams.get("tag"), allTags);
  }, [searchParams, allTags, selectedPillar]);

  useEffect(() => {
    if (selectedTag !== "all") setMoreFiltersOpen(true);
  }, [selectedTag]);

  const addressWith = (changes: Record<string, string | undefined>) => {
    const params = new URLSearchParams(searchParams.toString());
    for (const [name, value] of Object.entries(changes)) {
      if (value) params.set(name, value);
      else params.delete(name);
    }
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
  };

  const replaceFilters = (next: { pillar?: BlogPillar; tag?: string }) =>
    router.replace(addressWith({ pillar: next.pillar, tag: next.tag, page: undefined }), {
      scroll: false,
    });

  const goToPage = (page: number) => {
    showResults.current = true;
    router.push(addressWith({ page: page > 1 ? String(page) : undefined }), { scroll: false });
  };

  // Only after Next or Previous, never on arrival.
  useEffect(() => {
    if (!showResults.current) return;
    showResults.current = false;
    resultsHeading.current?.scrollIntoView({ block: "start", behavior: "instant" });
    resultsHeading.current?.focus({ preventScroll: true });
  }, [currentPage]);

  const handleSetTag = (tag: string) => {
    replaceFilters(tag === "all" ? {} : { tag });
  };

  useEffect(() => {
    if (searchInput === debouncedSearch) return;
    const timeout = window.setTimeout(() => {
      setDebouncedSearch(searchInput);
      if (searchParams.get("page")) {
        const params = new URLSearchParams(searchParams.toString());
        params.delete("page");
        const query = params.toString();
        router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
      }
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [searchInput, debouncedSearch, searchParams, pathname, router]);

  // Filter and sort posts
  const filteredAndSortedPosts = useMemo(() => {
    return filterAndSortPosts(blogData, selectedTag, sortBy, debouncedSearch, selectedPillar);
  }, [selectedTag, selectedPillar, sortBy, blogData, debouncedSearch]);

  const startingPosts =
    selectedPillar === "all" &&
    selectedTag === "all" &&
    !debouncedSearch &&
    sortBy === "newest" &&
    currentPage === 1
      ? getStartingArticles(blogData)
      : [];
  const featuredPost = filteredAndSortedPosts[0] || null;
  const recentPosts = useMemo(() => filteredAndSortedPosts.slice(1), [filteredAndSortedPosts]);
  const paginatedPosts = useMemo(
    () => paginatePosts(recentPosts, currentPage, BLOG_PAGE_SIZE),
    [recentPosts, currentPage]
  );

  const { fmtDate } = useI18n();

  const formatDate = (dateString: string) => {
    return fmtDate(dateString);
  };

  const renderPostCard = (post: BlogPostContent) => (
    <article
      key={post.id}
      className="bg-card group border-brand-dark/10 overflow-hidden rounded-[1.75rem] border shadow-[0_20px_50px_rgba(46,31,51,0.06)] transition-shadow hover:shadow-lg"
    >
      <Link href={`/blog/${post.id}`} className="block overflow-hidden">
        <ImageWithFallback
          src={post.coverImage}
          alt={post.coverAlt}
          className="h-56 w-full object-cover transition-transform duration-300 group-hover:scale-105"
        />
      </Link>

      <div className="space-y-4 p-6">
        <Badge variant="secondary" className="w-fit text-[11px]">
          {resolveBlogPillar(post)}
        </Badge>

        <h3 className="text-2xl leading-tight">
          <Link href={`/blog/${post.id}`} className="hover:text-primary transition-colors">
            {post.title}
          </Link>
        </h3>

        <p className="text-muted-foreground line-clamp-3 text-sm leading-relaxed">{post.excerpt}</p>

        <div className="flex items-center gap-3">
          <div className="flex -space-x-2">
            {getPostAuthors(post)
              .slice(0, 3)
              .map((author) => (
                <div
                  key={author.slug}
                  className="border-background bg-brand-warm h-9 w-9 overflow-hidden rounded-full border"
                >
                  {author.avatarImageUrl ? (
                    <ImageWithFallback
                      src={author.avatarImageUrl}
                      alt={author.avatarAlt || `${author.name} avatar`}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="text-brand-dark flex h-full w-full items-center justify-center text-xs font-medium">
                      {author.name
                        .split(" ")
                        .map((part) => part[0])
                        .join("")
                        .slice(0, 2)}
                    </div>
                  )}
                </div>
              ))}
          </div>
          <div className="min-w-0">
            <p className="text-brand-dark truncate text-sm font-medium">{getAuthorLabel(post)}</p>
            <p className="text-muted-foreground text-xs">
              {getPostAuthors(post).length > 1 ? "Contributors" : "Author"}
            </p>
          </div>
        </div>

        <div className="text-muted-foreground flex items-center justify-between border-t pt-2 text-sm">
          <span>{formatDate(post.date)}</span>
          <span>{post.readTime}</span>
        </div>

        <Button asChild variant="ghost" className="w-full justify-between">
          <Link href={`/blog/${post.id}`}>
            Read Article<span className="sr-only"> {post.title}</span>
          </Link>
        </Button>
      </div>
    </article>
  );

  return (
    <Layout showFooterNewsletter={false}>
      <section className="marketing-grid text-brand-white overflow-hidden px-4 py-8 md:py-10">
        <div className="container mx-auto max-w-6xl">
          <div className="grid items-center gap-6 lg:grid-cols-[0.95fr_1.05fr]">
            <div>
              <p className="text-brand-accent-light text-xs tracking-[0.3em] uppercase">
                Blog & Resources
              </p>
              <h1 className="mt-3 text-[2.25rem] leading-[1.08] tracking-[-0.03em] sm:text-4xl md:text-[2.75rem]">
                There's a lot of advice out there. How much of it is actually useful?
              </h1>
            </div>
            <div className="text-brand-white/80 space-y-4 text-base leading-relaxed md:text-lg">
              <p>
                I spend rather a lot of time reading research, questioning things we're told about
                our bodies and wondering what it all means when we actually try to put it into
                practice.
              </p>
              <p>This is where I share some of what I find.</p>
            </div>
          </div>
        </div>
      </section>
      <section className="section-wash py-12 md:py-16">
        <div className="container mx-auto max-w-6xl px-4">
          <div className="marketing-panel mb-10 rounded-[1.75rem] p-5 md:p-6">
            <div className="space-y-4">
              <div className="relative max-w-xl">
                <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
                <Input
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Search articles"
                  aria-label="Search articles"
                  className="pl-9"
                />
              </div>
              <Collapsible open={moreFiltersOpen} onOpenChange={setMoreFiltersOpen}>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-3">
                  <div className="flex flex-wrap gap-2" aria-label="Filter articles by category">
                    <Button
                      variant={
                        selectedTag === "all" && selectedPillar === "all" ? "default" : "outline"
                      }
                      size="sm"
                      onClick={() => replaceFilters({})}
                    >
                      All Articles
                    </Button>
                    {(["rehabilitation", "fitness", "wellbeing"] as BlogPillar[]).map((pillar) => (
                      <Button
                        key={pillar}
                        variant={selectedPillar === pillar ? "default" : "outline"}
                        size="sm"
                        onClick={() => replaceFilters({ pillar })}
                      >
                        {pillar}
                      </Button>
                    ))}
                  </div>
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" size="sm">
                      More filters
                      <ChevronDown
                        className={cn(
                          "h-4 w-4 transition-transform",
                          moreFiltersOpen && "rotate-180"
                        )}
                      />
                    </Button>
                  </CollapsibleTrigger>
                  <div className="ml-auto flex items-center gap-2">
                    <span className="text-muted-foreground text-sm">Sort by:</span>
                    <Select
                      value={sortBy}
                      onValueChange={(value) =>
                        router.replace(
                          addressWith({
                            sort: value === "newest" ? undefined : value,
                            page: undefined,
                          }),
                          { scroll: false }
                        )
                      }
                    >
                      <SelectTrigger
                        id="blog-sort"
                        aria-label="Sort blog posts by"
                        className="h-8 w-37.5"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="newest">Newest</SelectItem>
                        <SelectItem value="oldest">Oldest</SelectItem>
                        <SelectItem value="a-z">A-Z</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <CollapsibleContent className="mt-3">
                  <div className="flex flex-wrap gap-2" aria-label="Filter articles by topic">
                    {allTags.map((tag) => (
                      <Button
                        key={tag}
                        variant={selectedTag === tag ? "default" : "outline"}
                        size="sm"
                        onClick={() => handleSetTag(tag)}
                      >
                        {tag.toLocaleLowerCase("en-GB")}
                      </Button>
                    ))}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </div>
          </div>

          {featuredPost ? (
            <article className="bg-card border-brand-dark/10 mb-10 overflow-hidden rounded-[1.75rem] border shadow-[0_20px_50px_rgba(46,31,51,0.06)]">
              <div className="grid gap-0 lg:grid-cols-[1.05fr_0.95fr]">
                <Link
                  href={`/blog/${featuredPost.id}`}
                  className="relative block min-h-72 overflow-hidden lg:min-h-0"
                >
                  <ImageWithFallback
                    src={featuredPost.coverImage}
                    alt={featuredPost.coverAlt}
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                </Link>
                <div className="flex flex-col justify-center space-y-5 p-6 md:p-8">
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="secondary">Featured</Badge>
                    <Badge variant="outline">{resolveBlogPillar(featuredPost)}</Badge>
                  </div>
                  <div className="space-y-3">
                    <h2 className="text-3xl leading-tight md:text-4xl">
                      <Link
                        href={`/blog/${featuredPost.id}`}
                        className="hover:text-primary transition-colors"
                      >
                        {featuredPost.title}
                      </Link>
                    </h2>
                    <p className="text-muted-foreground line-clamp-4 leading-relaxed">
                      {featuredPost.excerpt}
                    </p>
                  </div>
                  <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
                    <span>{getAuthorLabel(featuredPost)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatDate(featuredPost.date)}</span>
                    {featuredPost.readTime ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{featuredPost.readTime}</span>
                      </>
                    ) : null}
                  </div>
                  <Button asChild className="w-fit">
                    <Link href={`/blog/${featuredPost.id}`}>Read featured article</Link>
                  </Button>
                </div>
              </div>
            </article>
          ) : null}

          {filteredAndSortedPosts.length === 0 ? (
            <div className="py-12 text-center">
              <p className="text-muted-foreground">
                No articles found for the selected filter or search.
              </p>
            </div>
          ) : null}

          {startingPosts.length > 0 && (
            <section aria-labelledby="starting-articles" className="mb-10">
              <h2 id="starting-articles" className="text-3xl">
                Somewhere to start.
              </h2>
              <p className="text-muted-foreground mt-3">
                If you're new here, these are a few of the questions I've particularly enjoyed
                exploring.
              </p>
              <ul className="mt-5 grid gap-3 md:grid-cols-2">
                {startingPosts.map((post) => (
                  <li key={post.id}>
                    <Link
                      className="marketing-panel block h-full rounded-xl p-4 font-medium hover:underline"
                      href={`/blog/${post.id}`}
                    >
                      {post.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {paginatedPosts.items.length > 0 ? (
            <>
              <div className="mb-5 flex items-end justify-between gap-4">
                <div>
                  <p className="text-brand-accent text-xs tracking-[0.2em] uppercase">
                    Recent articles
                  </p>
                  <h2
                    ref={resultsHeading}
                    tabIndex={-1}
                    className="mt-2 scroll-mt-32 text-2xl outline-none md:text-3xl"
                  >
                    More from the blog
                  </h2>
                </div>
                <p role="status" className="text-muted-foreground text-sm">
                  Page {paginatedPosts.currentPage} of {paginatedPosts.totalPages}
                </p>
              </div>
              <div className="grid gap-8 md:grid-cols-2 lg:grid-cols-3">
                {paginatedPosts.items.map((post) => renderPostCard(post))}
              </div>
              {paginatedPosts.totalPages > 1 ? (
                <nav
                  className="mt-8 flex items-center justify-center gap-3"
                  aria-label="Blog pagination"
                >
                  <Button
                    variant="outline"
                    disabled={paginatedPosts.currentPage === 1}
                    onClick={() => goToPage(paginatedPosts.currentPage - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    disabled={paginatedPosts.currentPage === paginatedPosts.totalPages}
                    onClick={() => goToPage(paginatedPosts.currentPage + 1)}
                  >
                    Next
                  </Button>
                </nav>
              ) : null}
            </>
          ) : null}
        </div>
      </section>

      <MarketingSection className="section-divider" compact contentClassName="max-w-4xl">
        <div className="marketing-panel rounded-4xl p-8 text-center md:p-10">
          <SectionHeading
            eyebrow="Newsletter"
            title="Fancy a little more of this?"
            description="Join me for personal reflections, accessible science and practical ideas for looking after your body, delivered straight to your inbox."
            align="center"
          />
          <div className="mt-8">
            <NewsletterInline buttonLabel="Join my newsletter" />
          </div>
        </div>
      </MarketingSection>
    </Layout>
  );
}
