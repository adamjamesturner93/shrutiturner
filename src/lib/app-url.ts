import { getBaseSiteUrlFromEnv } from "@/lib/env";

export function getBaseSiteUrl() {
  return getBaseSiteUrlFromEnv();
}

export function buildAbsoluteUrl(path: string) {
  const base = getBaseSiteUrl();
  if (!path.startsWith("/")) {
    return `${base}/${path}`;
  }
  return `${base}${path}`;
}
