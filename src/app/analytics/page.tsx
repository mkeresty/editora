"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import {
  analyticsPreference,
  setAnalyticsDisabled,
  subscribePreference,
} from "@/lib/analytics/preference";

export default function AnalyticsPreferencePage() {
  const preference = useSyncExternalStore(
    subscribePreference,
    analyticsPreference,
    () => null,
  );
  const [failed, setFailed] = useState(false);
  const disabled = preference === "disabled";
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col items-start gap-5 px-6 py-16">
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Refresh robots metadata and re-read the saved analytics preference on return. */}
      <a href="/" className="font-heading text-xl">
        Editora
      </a>
      <h1 className="font-heading text-3xl">Homepage analytics</h1>
      <p>
        We count homepage visits and how often people try editing the demo. We
        don’t collect what you type in the demo.
      </p>
      <p className="text-muted-foreground">
        Your choice stays in this browser. We also respect Do Not Track and
        Global Privacy Control. This setting doesn’t change account or workspace
        records.
      </p>
      <p role="status">
        {preference === null
          ? "Checking this browser…"
          : preference === "unavailable"
            ? "Storage is unavailable. Analytics are off while this browser blocks storage."
            : disabled
              ? "Analytics are off in this browser."
              : "This browser uses its default privacy settings."}
      </p>
      {preference && preference !== "unavailable" && (
        <Button
          onClick={() => {
            try {
              setAnalyticsDisabled(!disabled);
              setFailed(false);
            } catch {
              setFailed(true);
            }
          }}
        >
          {disabled ? "Restore browser defaults" : "Turn off analytics"}
        </Button>
      )}
      {failed && (
        <p role="alert">
          Couldn’t save this preference. Check your browser storage settings.
        </p>
      )}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Refresh robots metadata and re-read the saved analytics preference on return. */}
      <a className="text-sm underline underline-offset-4" href="/">
        Back to Editora
      </a>
    </main>
  );
}
