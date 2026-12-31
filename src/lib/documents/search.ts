export const MAX_SEARCH_LENGTH = 128;

export type DocumentMatch = {
  id: string;
  title: string;
  excerpt?: string | null;
};

export function searchTerm(input: unknown): string | null {
  if (typeof input !== "string" || input.includes("\0")) return null;
  const term = input.trim();
  return term.length >= 2 && term.length <= MAX_SEARCH_LENGTH ? term : null;
}

/** Prefer fresh titles and excerpts while preserving fuzzy local quick-open. */
export function mergeDocumentMatches(
  local: DocumentMatch[],
  matches: DocumentMatch[],
): DocumentMatch[] {
  if (!matches.length) return local;
  const seen = new Set(matches.map(({ id }) => id));
  return [...matches, ...local.filter(({ id }) => !seen.has(id))];
}
