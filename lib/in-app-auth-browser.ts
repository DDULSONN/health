import { safeInternalPath } from "./safe-internal-path";

const IN_APP_MARKERS = /kakaotalk|instagram|naver|fban|fbav|\bline\//i;

export function isInAppAuthBrowser(userAgent: string): boolean {
  return IN_APP_MARKERS.test(userAgent);
}

export function chromeLoginIntent(origin: string, next: string): string | null {
  const url = new URL("/login", origin);
  if (!["https:", "http:"].includes(url.protocol)) return null;
  url.searchParams.set("redirect", safeInternalPath(next));
  return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=${url.protocol.slice(0, -1)};package=com.android.chrome;end`;
}
