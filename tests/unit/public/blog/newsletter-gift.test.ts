import { expect, it, vi } from "vitest";
import { newsletterInvitation } from "@/lib/newsletter/lead-magnet";

const signup = vi.fn();
vi.mock("@/lib/content", () => ({
  getBlogPosts: async () => [],
  getNewsletterSignupContent: signup,
}));
vi.mock("@/views/blog", () => ({ BlogPage: () => null }));
const { default: Blog } = await import("@/app/(public)/blog/page");

it("uses the active Contentful gift title for the blog invitation", async () => {
  signup.mockResolvedValue({ leadMagnetTitle: "A new subscriber gift" });
  const page = await Blog();
  const view = page.props.children[1];
  expect(view.props.giftTitle).toBe("A new subscriber gift");
  expect(newsletterInvitation(view.props.giftTitle)).toContain(
    "welcome gift, I’ll send you “A new subscriber gift”"
  );
});
