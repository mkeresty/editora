import { inject, pageview } from "@vercel/analytics";

import { analyticsPreference } from "./preference";

function canMeasure() {
  return (
    process.env.NEXT_PUBLIC_VERCEL_ENV === "production" &&
    location.origin === "https://editora.sh" &&
    !navigator.webdriver &&
    analyticsPreference() === "default" &&
    location.pathname === "/" &&
    navigator.doNotTrack !== "1" &&
    !("globalPrivacyControl" in navigator && navigator.globalPrivacyControl)
  );
}

// The SDK adds document.referrer separately, after beforeSend. Never load it
// if the incoming page supplied more than a bare origin.
function originOnly(referrer: string) {
  if (!referrer) return true;
  if (!URL.canParse(referrer)) return false;
  const url = new URL(referrer);
  return /^https?:$/.test(url.protocol) && referrer === url.origin + "/";
}

export function recordHomepageVisit() {
  if (!canMeasure() || !originOnly(document.referrer)) return;
  inject({
    disableAutoTrack: true,
    beforeSend: ({ type }) =>
      type === "pageview" && canMeasure()
        ? { type, url: location.origin + "/" }
        : null,
  });
  pageview({ route: "/" });
}

export function recordDemoEdit() {
  if (!canMeasure()) return;
  void fetch("/api/demo-edit", {
    method: "POST",
    headers: { "X-Demo-Edit": "1" },
    credentials: "omit",
    mode: "same-origin",
    referrerPolicy: "strict-origin",
    keepalive: true,
  }).catch(() => {
    // Offline or blocked analytics must never interrupt editing.
  });
}
