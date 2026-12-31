import { ExternalLinkIcon } from "lucide-react";
import { githubRepositoryUrl } from "./github-url";

export function GithubLink({
  source,
  path,
  folder = false,
  current = false,
  children,
}: {
  source: { repository: string; branch: string };
  path?: string;
  folder?: boolean;
  current?: boolean;
  children?: React.ReactNode;
}) {
  const url = githubRepositoryUrl(
    source.repository,
    path === undefined
      ? undefined
      : { branch: source.branch, path, kind: folder ? "tree" : "blob" },
  );
  if (!url) return children ?? null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      data-command={current ? "githubOpen" : undefined}
      title={`Open ${path || source.repository} on GitHub`}
      aria-label={children ? undefined : "Open file on GitHub"}
      className={
        children
          ? "inline wrap-anywhere underline underline-offset-4 hover:text-foreground"
          : "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
      }
    >
      {children}
      <ExternalLinkIcon
        aria-hidden="true"
        className={
          children ? "ms-1 inline size-3.5 align-text-bottom" : "size-4"
        }
      />
    </a>
  );
}
