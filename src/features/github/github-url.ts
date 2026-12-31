type GithubResource = {
  branch: string;
  path: string;
  kind: "blob" | "tree";
};

function validSegment(value: string) {
  return !!value && value !== "." && value !== ".." && !value.includes("\\");
}

export function githubRepositoryUrl(
  repository: string,
  resource?: GithubResource,
) {
  const parts = repository.split("/");
  if (
    parts.length !== 2 ||
    !parts.every((part) => validSegment(part) && /^[a-zA-Z0-9_.-]+$/.test(part))
  )
    return null;
  const base = `https://github.com/${repository}`;
  if (!resource) return base;
  const { branch, path, kind } = resource;
  const segments = branch.split("/");
  if (path || kind === "blob") segments.push(...path.split("/"));
  if (!segments.every(validSegment)) return null;
  return `${base}/${kind}/${segments.map(encodeURIComponent).join("/")}`;
}
