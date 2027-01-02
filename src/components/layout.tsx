"use client";

import { dismissNewsletterPopup, newsletterPopupSuppressed } from "@/lib/newsletter-signup";
import { Header } from "./header";
import { Footer } from "./footer";
import { ScrollToTop } from "./scroll-to-top";
import { NewsletterPopup } from "./newsletter";
import { ReactNode, Suspense, useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useAuth } from "@/context/auth-context";

interface LayoutProps {
  children: ReactNode;
  showFooterNewsletter?: boolean;
  footerVariant?: "marketing" | "utility";
}

const RETRY_MS = 10_000;
/** Opening a page, or moving through a list, can scroll by itself. That isn't someone reading. */
const IGNORE_SCROLL_MS = 1_000;

/** Someone using a menu or part-way through a form shouldn't be interrupted. */
function visitorIsBusy() {
  if (document.querySelector('header [aria-expanded="true"], header details[open]')) return true;
  if (document.activeElement?.matches("input, select, textarea, iframe")) return true;
  return [
    ...document.querySelectorAll<HTMLInputElement>(
      "form textarea, form input:not([type=hidden], [type=checkbox], [type=radio])"
    ),
  ].some((field) => field.value.trim());
}

const discoveryPages = new Set(["/", "/about", "/blog", "/retreats"]);
function NewsletterPopupController({
  footerVariant,
}: {
  footerVariant: NonNullable<LayoutProps["footerVariant"]>;
}) {
  const [showPopup, setShowPopup] = useState(false);
  const pathname = usePathname();
  const { isAuthenticated } = useAuth();
  // Someone on a later page of the blog is already looking for something to read.
  const laterPage = Number(useSearchParams().get("page")) > 1;
  const canShowPopup =
    footerVariant === "marketing" && !isAuthenticated && discoveryPages.has(pathname) && !laterPage;
  useEffect(() => {
    if (!canShowPopup) {
      return;
    }

    if (newsletterPopupSuppressed()) return;
    let shown = false;
    let retryTimer = 0;
    const openedAt = Date.now();
    function openPopup() {
      if (
        shown ||
        newsletterPopupSuppressed() ||
        document.querySelector('[data-cookie-consent-banner], [role="dialog"]')
      )
        return;
      if (visitorIsBusy()) {
        // Put off, not dismissed: look again shortly.
        window.clearTimeout(retryTimer);
        retryTimer = window.setTimeout(openPopup, RETRY_MS);
        return;
      }
      shown = true;
      dismissNewsletterPopup();
      setShowPopup(true);
    }
    function handleScroll() {
      if (Date.now() - openedAt < IGNORE_SCROLL_MS) return;
      const distance = document.documentElement.scrollHeight - window.innerHeight;
      if (distance > 0 && window.scrollY >= distance * 0.45) openPopup();
    }
    const timer = window.setTimeout(openPopup, 30000);
    window.addEventListener("scroll", handleScroll, { passive: true });
    const afterConsent = () => {
      window.clearTimeout(retryTimer);
      retryTimer = window.setTimeout(openPopup, 30000);
    };
    window.addEventListener("analytics-consent", afterConsent);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(retryTimer);
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("analytics-consent", afterConsent);
    };
  }, [canShowPopup, pathname]);

  return (
    <NewsletterPopup
      isOpen={canShowPopup && showPopup}
      onClose={() => {
        dismissNewsletterPopup();
        setShowPopup(false);
      }}
    />
  );
}

export function Layout({
  children,
  showFooterNewsletter = true,
  footerVariant = "marketing",
}: LayoutProps) {
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main-content"
        className="focus:bg-primary focus:text-primary-foreground sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-100 focus:rounded-md focus:px-4 focus:py-2"
      >
        Skip to main content
      </a>
      <Suspense fallback={null}>
        <ScrollToTop />
      </Suspense>
      <Suspense fallback={null}>
        <Header />
      </Suspense>
      <main id="main-content" className="flex-1">
        {children}
      </main>
      <Footer showNewsletter={showFooterNewsletter} variant={footerVariant} />
      <Suspense fallback={null}>
        <NewsletterPopupController footerVariant={footerVariant} />
      </Suspense>
    </div>
  );
}
