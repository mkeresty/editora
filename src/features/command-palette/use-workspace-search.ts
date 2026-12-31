"use client";

import { useEffect, useState } from "react";

import { searchTerm, type DocumentMatch } from "@/lib/documents/search";

type SearchResponse = {
  workspaceId: string;
  query: string;
  matches: DocumentMatch[];
  failed: boolean;
};

export function useWorkspaceSearch(workspaceId: string, input: string) {
  const query = searchTerm(input);
  const [response, setResponse] = useState<SearchResponse | null>(null);

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const result = await fetch("/api/search", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workspaceId, query }),
          signal: controller.signal,
        });
        if (!result.ok) throw new Error("Search unavailable");
        const { matches } = (await result.json()) as {
          matches: DocumentMatch[];
        };
        if (!controller.signal.aborted) {
          setResponse({ workspaceId, query, matches, failed: false });
        }
      } catch {
        if (!controller.signal.aborted) {
          setResponse({ workspaceId, query, matches: [], failed: true });
        }
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [workspaceId, query]);

  const current =
    response?.workspaceId === workspaceId && response.query === query
      ? response
      : null;
  return {
    matches: current?.matches ?? [],
    loading: !!query && !current,
    failed: current?.failed ?? false,
  };
}
