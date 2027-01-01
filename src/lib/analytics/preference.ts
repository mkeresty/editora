// This is a browser preference, never a visitor identifier or account property.
const key = "editora.analytics.disabled";

export function analyticsPreference() {
  try {
    return localStorage.getItem(key) === "1" ? "disabled" : "default";
  } catch {
    // If a prior opt-out cannot be read, fail closed.
    return "unavailable";
  }
}

export function setAnalyticsDisabled(disabled: boolean) {
  if (disabled) localStorage.setItem(key, "1");
  else localStorage.removeItem(key);
  window.dispatchEvent(new Event("editora-analytics-change"));
}

export function subscribePreference(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener("editora-analytics-change", refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener("editora-analytics-change", refresh);
  };
}
