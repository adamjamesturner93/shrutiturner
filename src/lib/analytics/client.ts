"use client";
import { cleanupDedupe, validDedupeRecord, DEDUPE_PREFIX } from "./storage";
import {
  ATTRIBUTION_KEY,
  ATTRIBUTION_TTL,
  campaignFromSearch,
  restoredAttribution,
  safeReferrer,
  type Attribution,
} from "./attribution";

let attribution: Attribution = {};
let attributionPage = "";
let attributionExpires = 0;
function clearAttribution() {
  attribution = {};
  attributionExpires = 0;
  attributionPage = "";
  try {
    sessionStorage.removeItem(ATTRIBUTION_KEY);
  } catch {
    /* Optional storage. */
  }
}
// Called only after production, route and consent checks. Never retain pre-consent URLs.
function updateAttribution(path: string) {
  if (attributionPage === path) return;
  const now = Date.now();
  let previous: Attribution | null = null;
  try {
    previous = restoredAttribution(sessionStorage.getItem(ATTRIBUTION_KEY), now);
  } catch {
    /* Optional storage. */
  }
  const campaign = campaignFromSearch(location.search);
  const referrer = safeReferrer(document.referrer);
  attribution = campaign || previous || (referrer ? { page_referrer: referrer } : {});
  attributionPage = path;
  attributionExpires = now + ATTRIBUTION_TTL;
  try {
    if (Object.keys(attribution).length)
      sessionStorage.setItem(
        ATTRIBUTION_KEY,
        JSON.stringify({ ...attribution, expires: now + ATTRIBUTION_TTL })
      );
    else sessionStorage.removeItem(ATTRIBUTION_KEY);
  } catch {
    /* In-memory attribution still works for this page. */
  }
}

import {
  CONSENT_COOKIE,
  CONSENT_KEY,
  MEASUREMENT_ID,
  permittedPath,
  type Consent,
  type Events,
} from "./contracts";

let frame: HTMLIFrameElement | null = null;
let enabled = false;
let registered: string | null = null;
let currentPath = "";
let lastPage = "";
let scrolledPage = "";
// Everything about the page an event happened on is kept with it while the tag loads.
type Queued = {
  name: keyof Events;
  params: object;
  key: string | null;
  path: string;
  title: string;
  attribution: Attribution;
  at: number;
};
let pending: Queued[] = [];
let ready = false;
let storageFailed = false;
export function readConsent(): Consent {
  if (storageFailed) return null;
  try {
    const value = JSON.parse(localStorage.getItem(CONSENT_KEY) || "null");
    return value?.expires > Date.now() && ["granted", "denied"].includes(value.choice)
      ? value.choice
      : null;
  } catch {
    return null;
  }
}
export function saveConsent(choice: Exclude<Consent, null>) {
  if (readConsent() !== "granted") clearAttribution();
  storageFailed = false;
  try {
    localStorage.setItem(
      CONSENT_KEY,
      JSON.stringify({ choice, expires: Date.now() + 180 * 86400000 })
    );
    document.cookie = `${CONSENT_COOKIE}=${choice}; Path=/; Max-Age=15552000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  } catch {
    storageFailed = true;
    stopAnalytics();
    window.dispatchEvent(new Event("analytics-consent"));
    return;
  }
  if (choice === "denied") {
    clearAttribution();
    try {
      cleanupDedupe(localStorage, true);
      sessionStorage.removeItem("st-analytics-plan");
      sessionStorage.removeItem(CARRIED_KEY);
    } catch {
      /* Optional storage. */
    }
    stopAnalytics();
    // This first-party deletion never returns a receipt or sends an analytics event.
    void fetch("/api/analytics/receipt", { method: "DELETE", keepalive: true }).catch(() => {});
    for (const cookie of document.cookie.split(";")) {
      const name = cookie.trim().split("=")[0];
      if (!/^_ga(?:_|$)/.test(name)) continue;
      for (const domain of ["", "; Domain=shrutiturner.co.uk", "; Domain=.shrutiturner.co.uk"])
        document.cookie = `${name}=; Max-Age=0; Path=/${domain}`;
    }
  }
  window.dispatchEvent(new Event("analytics-consent"));
}
export function registerAnalyticsPage(path: string) {
  registered = path;
  window.dispatchEvent(new Event("analytics-page"));
  return () => {
    if (registered === path) registered = null;
  };
}
export function canMeasure() {
  return (
    enabled &&
    readConsent() === "granted" &&
    currentPath === location.pathname &&
    permittedPath(location.pathname, registered)
  );
}
// The frame can never hold focus, so tell Google's own timer when the visitor's page gains or
// loses it. The tag still measures the time itself; nothing here creates or estimates it.
function signalFrame(type: "focus" | "blur" | "pagehide") {
  try {
    frame?.contentWindow?.dispatchEvent(new Event(type));
  } catch {
    /* A blocked analytics frame must not affect the page. */
  }
}
export function stopAnalytics({ leavingPage = false } = {}) {
  // Send the time already earned on a permitted page before leaving it, never after withdrawal.
  if (leavingPage && ready && readConsent() === "granted") signalFrame("pagehide");
  // Removing the browsing context also destroys Google's timers/listeners. A removed script alone would not.
  try {
    const context = frame?.contentWindow as
      | (Window & { gtag?: (...args: unknown[]) => void; [key: `ga-disable-${string}`]: boolean })
      | null;
    if (context) {
      context[`ga-disable-${MEASUREMENT_ID}`] = true;
      context.gtag?.("consent", "update", {
        analytics_storage: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
      });
    }
  } catch {
    /* A blocked analytics frame must not block navigation. */
  }
  if (pending.some((item) => item.name === "page_view")) lastPage = "";
  if (leavingPage && readConsent() === "granted") carryEvents(pending);
  frame?.remove();
  frame = null;
  ready = false;
  pending = [];
  currentPath = "";
}
// A visitor can act and leave before the tag has loaded, for example to pay. What they did is sent
// from the next page that may be measured, still described as happening on the original page.
// Page views and scrolling are left out: they only describe the visit that has just ended.
export const CARRIED_KEY = "st-analytics-pending";
const CARRIED_TTL = 1800000;
const carriable = (item: Queued) =>
  item.name !== "page_view" &&
  item.name !== "scroll" &&
  item.at <= Date.now() &&
  item.at + CARRIED_TTL > Date.now() &&
  permittedPath(item.path, item.path);
function carriedEvents(): Queued[] {
  try {
    const items = JSON.parse(sessionStorage.getItem(CARRIED_KEY) || "[]");
    return Array.isArray(items) ? items.filter(carriable) : [];
  } catch {
    return [];
  }
}
function carryEvents(items: Queued[]) {
  const kept = [...carriedEvents(), ...items.filter(carriable)].slice(-20);
  try {
    if (kept.length) sessionStorage.setItem(CARRIED_KEY, JSON.stringify(kept));
    else sessionStorage.removeItem(CARRIED_KEY);
  } catch {
    /* Optional storage. */
  }
}
function send(name: keyof Events, params: object, key: string | null = null) {
  maintainAnalyticsStorage();
  if (!canMeasure() || !frame) return;
  const item: Queued = {
    name,
    params,
    key,
    path: currentPath,
    title: document.title,
    attribution,
    at: Date.now(),
  };
  if (!ready) {
    if (!key || !pending.some((queued) => queued.key === key)) pending.push(item);
    return;
  }
  deliver(item);
}
function deliver({ name, params, key, path, title, attribution }: Queued) {
  if (!canMeasure() || !frame) return;
  if (key && validDedupeRecord(localStorage.getItem(key))) return;
  const context = frame.contentWindow as Window & { gtag?: (...args: unknown[]) => void };
  // Also title Google's automatic events, using the title the page has now rather than on arrival.
  context.gtag?.("set", { page_title: document.title });
  context.gtag?.("event", name, {
    page_location: `https://shrutiturner.co.uk${path}`,
    page_title: title,
    page_referrer: "",
    ...params,
    ...attribution,
  });
  // Record a one-off conversion only once the tag has it, so an interrupted page can retry.
  if (key) localStorage.setItem(key, JSON.stringify({ recordedAt: Date.now() }));
}
export function track<K extends keyof Events>(name: K, params: Events[K], once?: string) {
  try {
    if (!canMeasure()) return;
    cleanupDedupe(localStorage);
    const key = once ? `${DEDUPE_PREFIX}${name}:${once}` : null;
    if (key && validDedupeRecord(localStorage.getItem(key))) return;
    send(name, params, key);
  } catch {
    /* Analytics must never interrupt a transaction. */
  }
}
export function syncAnalytics(production: boolean) {
  maintainAnalyticsStorage();
  enabled = production;
  if (!production || readConsent() !== "granted" || !permittedPath(location.pathname, registered)) {
    stopAnalytics();
    if (readConsent() !== "granted") clearAttribution();
    if (lastPage !== location.pathname) lastPage = "";
    return;
  }
  const path = location.pathname;
  if (currentPath && currentPath !== path) stopAnalytics({ leavingPage: true });
  currentPath = path;
  updateAttribution(path);
  if (!frame) {
    frame = document.createElement("iframe");
    // Laid out but invisible. In a display:none frame Google reports a 90% scroll on every load.
    frame.style.cssText =
      "position:fixed;top:0;left:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
    frame.tabIndex = -1;
    frame.title = "Analytics";
    frame.setAttribute("aria-hidden", "true");
    frame.referrerPolicy = "no-referrer";
    // Only the permitted path and allowlisted attribution are interpolated, never raw URLs or user data. Automatic interactions occur in an empty document, not in the form document.
    const defaults = JSON.stringify({
      page_location: `https://shrutiturner.co.uk${path}`,
      page_referrer: "",
      ...attribution,
    }).replace(/</g, "\\u003c");
    const frameHtml = `<!doctype html><html><head><meta name="referrer" content="no-referrer"><title>Website analytics</title></head><body><div style="height:10000px"></div><script>
      document.hasFocus=function(){return parent.document.hasFocus()};
      // Once disabled, removing this frame must not make Google send what it was still holding.
      ['pagehide','beforeunload','unload','visibilitychange'].forEach(function(type){addEventListener(type,function(e){if(window['ga-disable-${MEASUREMENT_ID}'])e.stopImmediatePropagation()},true)});
      window.dataLayer=[];function gtag(){dataLayer.push(arguments)};
      gtag('consent','default',{analytics_storage:'denied',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
      gtag('consent','update',{analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
      gtag('js',new Date());
      gtag('config','${MEASUREMENT_ID}',{send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false,cookie_domain:'shrutiturner.co.uk',cookie_expires:15552000,cookie_update:false,...${defaults}});
      addEventListener('message',function(e){if(e.source!==parent||e.origin!=='https://shrutiturner.co.uk')return;
        if(e.data.type==='stop'){window['ga-disable-${MEASUREMENT_ID}']=true;gtag('consent','update',{analytics_storage:'denied',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});return;}
        if(e.data.type==='event')gtag('event',e.data.name,e.data.params);
      });
      var s=document.createElement('script');s.async=true;s.src='https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}';
      s.onload=function(){parent.postMessage({type:'analytics-ready'},'https://shrutiturner.co.uk')};document.head.appendChild(s);
    </script></body></html>`;
    const target = frame;
    target.addEventListener(
      "load",
      () => {
        if (frame !== target || !canMeasure()) return;
        const document = target.contentDocument;
        if (!document) return;
        document.open();
        document.write(frameHtml);
        document.close();
      },
      { once: true }
    );
    target.src = "/api/analytics/frame";
    document.body.appendChild(target);
  }
  if (lastPage !== path) {
    const previous = lastPage;
    lastPage = path;
    scrolledPage = "";
    track("page_view", {
      page_location: `https://shrutiturner.co.uk${path}`,
      page_referrer: previous ? `https://shrutiturner.co.uk${previous}` : "",
    });
  }
}
export function receiveAnalyticsMessage(event: MessageEvent) {
  if (
    event.source !== frame?.contentWindow ||
    event.origin !== location.origin ||
    event.data?.type !== "analytics-ready" ||
    !canMeasure()
  )
    return;
  ready = true;
  const queue = pending;
  pending = [];
  const carried = carriedEvents();
  try {
    sessionStorage.removeItem(CARRIED_KEY);
  } catch {
    /* Optional storage. */
  }
  // The title can change after a client-side navigation, so this page's own events use the latest.
  for (const item of carried) deliver(item);
  for (const item of queue) deliver({ ...item, title: document.title, attribution });
  window.dispatchEvent(new Event("analytics-ready-client"));
}
// Destroy the tag synchronously before a client-side route change can expose private pages.
export function installNavigationGuard() {
  const push = history.pushState.bind(history),
    replace = history.replaceState.bind(history);
  const changed = (url?: string | URL | null) => {
    if (url && new URL(url, location.href).pathname !== location.pathname)
      stopAnalytics({ leavingPage: true });
  };
  history.pushState = (...args) => {
    changed(args[2]);
    push(...args);
  };
  history.replaceState = (...args) => {
    changed(args[2]);
    replace(...args);
  };
  const onPop = () => {
    if (currentPath !== location.pathname) stopAnalytics({ leavingPage: true });
  };
  const onPageHide = () => stopAnalytics({ leavingPage: true });
  // Returning through the browser's back/forward cache is a new visit to the page.
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) lastPage = "";
  };
  const onFocus = () => signalFrame("focus");
  const onBlur = () => signalFrame("blur");
  // The visitor's own scrolling, once per page view. The frame cannot observe it.
  const onScroll = () => {
    if (window.scrollY <= 0 || scrolledPage === location.pathname || !canMeasure()) return;
    const reached = window.scrollY + window.innerHeight;
    if (reached < document.documentElement.scrollHeight * 0.9) return;
    scrolledPage = location.pathname;
    track("scroll", { percent_scrolled: 90 });
  };
  window.addEventListener("popstate", onPop);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("focus", onFocus);
  window.addEventListener("blur", onBlur);
  window.addEventListener("scroll", onScroll, { passive: true });
  return () => {
    history.pushState = push;
    history.replaceState = replace;
    window.removeEventListener("popstate", onPop);
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("pageshow", onPageShow);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("scroll", onScroll);
    stopAnalytics();
  };
}

export function rememberPlan(plan: "monthly" | "weekly" | "one_to_one") {
  try {
    if (canMeasure())
      sessionStorage.setItem(
        "st-analytics-plan",
        JSON.stringify({ plan, expires: Date.now() + 1800000 })
      );
  } catch {
    /* Optional attribution. */
  }
}
export function recalledPlan(): "monthly" | "weekly" | "one_to_one" | undefined {
  try {
    if (!canMeasure()) return;
    const data = JSON.parse(sessionStorage.getItem("st-analytics-plan") || "null");
    if (data?.expires > Date.now() && ["monthly", "weekly", "one_to_one"].includes(data.plan))
      return data.plan;
    sessionStorage.removeItem("st-analytics-plan");
  } catch {
    /* Optional attribution. */
  }
}

// Expired records are never reused; physical cleanup runs while the page is active
// and on its next visit (browser storage has no background expiry API).
export function maintainAnalyticsStorage() {
  try {
    const granted = readConsent() === "granted";
    cleanupDedupe(localStorage, !granted);
    const plan = JSON.parse(sessionStorage.getItem("st-analytics-plan") || "null");
    if (!granted) sessionStorage.removeItem(CARRIED_KEY);
    if (!granted || !plan || !(plan.expires > Date.now()) || plan.expires > Date.now() + 1800000)
      sessionStorage.removeItem("st-analytics-plan");
    if (!granted) clearAttribution();
    else if (attributionExpires && attributionExpires <= Date.now()) {
      clearAttribution();
      // Drop expired campaign defaults without losing subsequent conversions.
      stopAnalytics({ leavingPage: true });
      attributionPage = location.pathname;
      syncAnalytics(enabled);
    } else {
      const stored = sessionStorage.getItem(ATTRIBUTION_KEY);
      if (stored && !restoredAttribution(stored, Date.now()))
        sessionStorage.removeItem(ATTRIBUTION_KEY);
    }
  } catch {
    /* Cleanup must never interrupt a transaction. */
  }
}
