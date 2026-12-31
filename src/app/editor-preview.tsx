"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";

import { recordDemoEdit, recordHomepageVisit } from "@/lib/analytics/homepage";

// Never start a room, create a guest identity or render a tab's private text on the server.
const Demo = dynamic(() => import("./demo-editor"), {
  ssr: false,
  loading: () => (
    <div
      className="grid min-h-[580px] place-items-center rounded-xl border text-sm text-muted-foreground"
      role="status"
    >
      Opening editor…
    </div>
  ),
});

export function EditorPreview({ allowAnalytics }: { allowAnalytics: boolean }) {
  useEffect(() => {
    if (allowAnalytics) recordHomepageVisit();
  }, [allowAnalytics]);
  return (
    <section id="demo" aria-label="Try Editora" className="scroll-mt-5">
      <Demo onFirstEdit={allowAnalytics ? recordDemoEdit : undefined} />
    </section>
  );
}
