"use client";

import dynamic from "next/dynamic";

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

export function EditorPreview() {
  return (
    <section id="demo" aria-label="Try Editora" className="scroll-mt-5">
      <Demo />
    </section>
  );
}
