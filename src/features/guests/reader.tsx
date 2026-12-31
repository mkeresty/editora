"use client";

import { useEffect, useMemo, useState } from "react";
import { highlightMarkdown } from "@/features/editor/markdown-highlight";
import { cn } from "@/lib/utils";

type Snapshot = { title: string; contentMd: string };

export function GuestReader({ grantId }: { grantId: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [message, setMessage] = useState("Checking access…");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let current: AbortController | undefined;
    function pause() {
      clearTimeout(timer);
      current?.abort();
      setSnapshot(null);
      setMessage("Checking access…");
    }
    async function refresh() {
      if (document.hidden) return;
      current?.abort();
      const controller = new AbortController();
      current = controller;
      try {
        const response = await fetch(
          "/api/guest/" + encodeURIComponent(grantId),
          {
            cache: "no-store",
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(8000),
            ]),
          },
        );
        if (controller.signal.aborted) return;
        if (response.status === 404) {
          setSnapshot(null);
          setMessage(
            "Access unavailable. Ask the document owner for a new invitation.",
          );
          return;
        }
        if (!response.ok) throw new Error("Snapshot unavailable");
        const next: Snapshot = await response.json();
        if (controller.signal.aborted) return;
        setSnapshot(next);
      } catch {
        if (controller.signal.aborted) return;
        setSnapshot(null);
        setMessage("Could not verify access. Retrying…");
      }
      timer = setTimeout(refresh, 5000);
    }
    function visibility() {
      pause();
      if (!document.hidden) void refresh();
    }
    void refresh();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", pause);
    window.addEventListener("pageshow", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", pause);
      window.removeEventListener("pageshow", visibility);
      clearTimeout(timer);
      current?.abort();
    };
  }, [grantId]);

  // Render source as inert React text. Even raw HTML and image references
  // cannot fetch third-party resources or expose the guest's address.
  const lines = useMemo(
    () => highlightMarkdown(snapshot?.contentMd ?? ""),
    [snapshot?.contentMd],
  );
  if (!snapshot)
    return (
      <main role="status" className="m-auto p-6 text-center">
        {message}
      </main>
    );
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 py-12">
      <header className="flex flex-col gap-2 border-b pb-6">
        <p className="text-sm text-muted-foreground">
          Guest view · Read only · Updates after saves
        </p>
        <h1 className="font-heading text-3xl font-semibold wrap-anywhere">
          {snapshot.title}
        </h1>
      </header>
      <article
        aria-label="Saved Markdown"
        className="whitespace-pre-wrap wrap-anywhere leading-8"
      >
        {lines.map((line, i) => (
          <div key={i}>
            {line.length ? (
              line.map(({ kind, text }, j) => (
                <span
                  key={j}
                  className={cn({
                    "font-heading text-xl font-semibold": kind === "heading",
                    "text-muted-foreground": kind === "marker",
                    "font-semibold": kind === "strong",
                    italic: kind === "emphasis",
                    "line-through": kind === "strike",
                    "font-mono text-sm text-syntax-code": kind === "code",
                    "text-syntax-link": kind === "url" || kind === "link",
                  })}
                >
                  {text}
                </span>
              ))
            ) : (
              <br />
            )}
          </div>
        ))}
      </article>
    </main>
  );
}
