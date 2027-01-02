import { afterEach, expect, it, vi } from "vitest";
import { submitNewsletterSignup } from "@/lib/newsletter-signup";

const signup = {
  email: "reader@example.com",
  marketingOptIn: true,
  consent: true,
  source: "footer" as const,
  turnstileToken: "token",
};
afterEach(() => vi.unstubAllGlobals());

it("reports a lost connection so the form can offer another try", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
  await expect(submitNewsletterSignup(signup)).resolves.toEqual({
    ok: false,
    message: "We couldn’t connect. Check your internet connection and try again.",
  });
});

it("passes on the site's own message when it refuses", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({ message: "Too many requests." }, { status: 429 }))
  );
  await expect(submitNewsletterSignup(signup)).resolves.toMatchObject({
    ok: false,
    message: "Too many requests.",
  });
});
