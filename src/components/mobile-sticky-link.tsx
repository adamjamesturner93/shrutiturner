"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

const EDITABLE =
  'input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="range"]), textarea, select, [contenteditable="true"]';
const OVERLAY =
  '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], header [aria-expanded="true"], [data-cookie-consent-banner]';

/**
 * One action link at the bottom of small screens. It appears once the page's own
 * [data-hero-cta] has scrolled away, and steps aside for its destination, a matching link,
 * the on-screen keyboard, dialogs and the consent banner.
 */
export function MobileStickyLink({ href, label }: { href: string; label: string }) {
  const [visible, setVisible] = useState(false);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
      const onScreen = (element: Element) => {
        const box = element.getBoundingClientRect();
        return box.height > 0 && box.bottom > top && box.top < window.innerHeight;
      };
      const hero = [...document.querySelectorAll("[data-hero-cta]")].find(
        (element) => element.getClientRects().length
      );
      const viewport = window.visualViewport;
      const typing =
        document.activeElement?.matches(EDITABLE) ||
        (viewport ? viewport.height * viewport.scale < window.innerHeight * 0.75 : false);
      const blocked = !hero || typing || document.querySelector(OVERLAY);
      const matching = [
        ...document.querySelectorAll(`main a[href="${href}"], main a[href^="${href}?"]`),
      ].filter((link) => !link.closest("nav") && !bar.current?.contains(link));
      const target = href.startsWith("#") && document.querySelector(href);
      const redundant = matching.some(onScreen) || (target && onScreen(target));
      // Never pull the link out from under someone who has reached it with the keyboard.
      const inUse = bar.current?.querySelector("a")?.matches(":focus-visible");
      setVisible(!blocked && (inUse || (hero.getBoundingClientRect().bottom <= top && !redundant)));
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(update);
    };
    schedule();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: ["open", "role", "aria-expanded"],
    });
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    document.addEventListener("focusin", schedule);
    document.addEventListener("focusout", schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
      document.removeEventListener("focusin", schedule);
      document.removeEventListener("focusout", schedule);
    };
  }, [href]);

  return (
    <div
      ref={bar}
      data-mobile-action
      hidden={!visible}
      className={`${visible ? "block" : "hidden"} bg-background/95 fixed inset-x-0 bottom-0 z-40 border-t px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur lg:hidden`}
    >
      <Button asChild size="lg" className="w-full">
        {href.startsWith("#") ? (
          <a
            href={href}
            onClick={() =>
              document.querySelector<HTMLElement>(href)?.focus({ preventScroll: true })
            }
          >
            {label}
          </a>
        ) : (
          <Link href={href}>{label}</Link>
        )}
      </Button>
    </div>
  );
}
