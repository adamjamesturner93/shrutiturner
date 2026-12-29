"use client";

import { useEffect, useState } from "react";
import type { NewsletterSignupContent } from "@/lib/content/types";
import {
  CANONICAL_LEAD_MAGNET,
  NEWSLETTER_HEADLINE,
  NEWSLETTER_BODY,
  newsletterInvitation,
  NEWSLETTER_BUTTON,
} from "@/lib/newsletter/lead-magnet";

const DEFAULT_SIGNUP_COPY: NewsletterSignupContent = {
  slug: "default",
  hookText: NEWSLETTER_HEADLINE,
  formPlaceholder: "your.email@example.com",
  buttonLabel: NEWSLETTER_BUTTON,
  successMessage: "Please check your inbox to confirm your email address.",
  consentText: "No spam. Unsubscribe anytime.",
  popupTitle: NEWSLETTER_HEADLINE,
  popupDescription: NEWSLETTER_BODY,
  leadMagnetTitle: CANONICAL_LEAD_MAGNET.title,
};

// The footer form and the popup share one request.
let request: Promise<NewsletterSignupContent | null> | null = null;
function loadSignupCopy() {
  request ??= fetch("/api/content/newsletter-signup")
    .then((res) => (res.ok ? (res.json() as Promise<NewsletterSignupContent>) : null))
    .catch(() => null)
    .then((data) => {
      if (!data) request = null;
      return data;
    });
  return request;
}

export function useNewsletterSignupCopy() {
  const [copy, setCopy] = useState<NewsletterSignupContent>(DEFAULT_SIGNUP_COPY);

  useEffect(() => {
    let active = true;

    void loadSignupCopy().then((data) => {
      if (!active || !data) return;
      setCopy({
        ...DEFAULT_SIGNUP_COPY,
        ...data,
        // Approved general invitation; preserve provider consent and guide-specific content.
        hookText: NEWSLETTER_HEADLINE,
        popupTitle: NEWSLETTER_HEADLINE,
        popupDescription: newsletterInvitation(data.leadMagnetTitle),
        buttonLabel: NEWSLETTER_BUTTON,
      });
    });
    return () => {
      active = false;
    };
  }, []);

  return copy;
}
