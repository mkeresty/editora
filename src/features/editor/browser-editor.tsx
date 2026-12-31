"use client";

import dynamic from "next/dynamic";

// Keep Tiptap and the browser's Yjs provider out of the server renderer. The
// server action validating comment anchors has its own server-side Yjs module.
export const BrowserEditor = dynamic(
  () => import("./document-editor").then((module) => module.DocumentEditor),
  {
    ssr: false,
    loading: () => (
      <div
        role="status"
        className="flex h-full items-center justify-center bg-workspace text-sm text-muted-foreground"
      >
        Opening document…
      </div>
    ),
  },
);
