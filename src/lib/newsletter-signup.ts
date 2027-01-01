"use client";

import { track } from "@/lib/analytics/client";

const popupDismissedUntil = "newsletter_popup_dismissed_until";

export function dismissNewsletterPopup() {
  try {
    localStorage.setItem(popupDismissedUntil, String(Date.now() + 30 * 86400000));
  } catch {
    // Storage can be unavailable in private browsing.
  }
}

export function newsletterPopupSuppressed() {
  try {
    return (
      sessionStorage.getItem("newsletter_shown") === "true" ||
      Number(localStorage.getItem(popupDismissedUntil)) > Date.now()
    );
  } catch {
    return false;
  }
}

export interface NewsletterSignupPayload {
  email: string;
  firstName?: string;
  marketingOptIn: boolean;
  consent: boolean;
  source: "popup" | "inline" | "footer" | "homepage" | "subscribe" | "holding-page";
  turnstileToken: string;
}

export async function submitNewsletterSignup(payload: NewsletterSignupPayload): Promise<{
  ok: boolean;
  message?: string;
  state?: "pending" | "subscribed";
}> {
  const request = fetch("/api/newsletter/subscribe", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ...payload,
      honeypot: "",
    }),
  });
  const res = await request.catch(() => null);
  if (!res)
    return {
      ok: false,
      message: "We couldn’t connect. Check your internet connection and try again.",
    };

  const data = (await res.json().catch(() => null)) as {
    message?: string;
    state?: "pending" | "subscribed";
  } | null;
  if (res.ok) {
    dismissNewsletterPopup();
    // Only a signup now waiting for its email to be confirmed is new. An address that is already
    // confirmed, or a reply without a clear answer, is not counted.
    if (data?.state === "pending")
      track("newsletter_submit", { signup_type: "newsletter", signup_location: payload.source });
  }
  return {
    ok: res.ok,
    message: data?.message,
    state: data?.state,
  };
}
