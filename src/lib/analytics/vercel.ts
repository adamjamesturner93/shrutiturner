import { campaignFromSearch } from "./attribution";

// Vercel receives page addresses by default. Remove query strings, fragments, and the parts of
// paths that are credentials or identify a member's own record. Page views are still counted.
const SECRET_SEGMENTS: Array<[RegExp, string]> = [
  [/^(\/retreats\/balance)\/[^/]+/, "$1/[token]"],
  [/^(\/gift\/redeem)\/[^/]+/, "$1/[code]"],
  [/^(\/r)\/[^/]+/, "$1/[code]"],
  [/^(\/dashboard\/retreats\/(?:registration|host))\/[^/]+/, "$1/[id]"],
  [/^(\/(?:dashboard|admin)\/(?:[a-z-]+\/)*)(?=[^/]*\d)[^/]+/, "$1[id]"],
];

export function safeVercelUrl(value: string): string | null {
  try {
    const url = new URL(value);
    const path = SECRET_SEGMENTS.reduce(
      (current, [pattern, replacement]) => current.replace(pattern, replacement),
      url.pathname
    );
    const campaign = campaignFromSearch(url.search);
    const query = campaign
      ? `?${new URLSearchParams({
          utm_source: campaign.campaign_source!,
          utm_medium: campaign.campaign_medium!,
          ...(campaign.campaign_name ? { utm_campaign: campaign.campaign_name } : {}),
        })}`
      : "";
    return `${url.origin}${path}${query}`;
  } catch {
    return null;
  }
}
