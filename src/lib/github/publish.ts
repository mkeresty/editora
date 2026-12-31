import { createHash } from "node:crypto";

import { decryptField, encryptField } from "@/db/encryption";
import {
  GitHubImportError,
  inspectNewGithubPath,
  readGithubMarkdown,
  readResponse,
} from "./import";

type Source = Pick<
  Awaited<ReturnType<typeof readGithubMarkdown>>,
  "repositoryId" | "repository" | "path" | "branch" | "commitSha"
> & { blobSha: string | null };
type Review = Source & {
  workspaceId: string;
  userId: string;
  documentId: string;
  draft: string;
  credential: string;
  expires: number;
};
const PURPOSE = "github.publish_review";
const stale =
  "The saved draft, branch or access changed. Compare the file again.";
const uncertain =
  "Could not confirm publication. Check GitHub before comparing again.";

function fingerprint(value: string) {
  return createHash("sha256").update(value).digest("base64url");
}

// A null blob SHA binds this review to creation at a verified empty path.
// Neither the draft nor the credential goes into the client-side receipt.
export function createReview(
  userId: string,
  workspaceId: string,
  documentId: string,
  token: string,
  { repositoryId, repository, branch, path, commitSha, blobSha }: Source,
  local: string,
) {
  const receipt: Review = {
    userId,
    workspaceId,
    documentId,
    repositoryId,
    repository,
    branch,
    path,
    commitSha,
    blobSha,
    draft: fingerprint(local),
    credential: fingerprint(token),
    expires: Date.now() + 5 * 60_000,
  };
  return {
    receipt: encryptField(PURPOSE, JSON.stringify(receipt)),
    repository,
    branch,
    path,
    commitSha,
  };
}

export function openReview(
  userId: string,
  workspaceId: string,
  token: string,
  receipt: string,
): Review {
  try {
    if (receipt.length > 12000) throw new Error();
    const review: Review = JSON.parse(decryptField(PURPOSE, receipt));
    if (
      review.userId !== userId ||
      review.workspaceId !== workspaceId ||
      review.credential !== fingerprint(token) ||
      review.expires <= Date.now()
    )
      throw new Error();
    return review;
  } catch {
    throw new GitHubImportError("Review expired. Compare the file again.");
  }
}

export async function graphql(token: string, query: string, variables: object) {
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(7_000),
    headers: {
      Authorization: "Bearer " + token,
      "User-Agent": "Editora-publish",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = await readResponse(response);
  if (body.errors || !body.data) throw new Error();
  return body.data;
}

// Recheck installation access with the independent publisher, even if the
// read-only App already displayed the diff. Pin the ref by repository ID.
export async function checkBranch(token: string, review: Review) {
  const remote =
    review.blobSha === null
      ? await inspectNewGithubPath(token, review)
      : await readGithubMarkdown(token, review, true);
  if (
    remote.repositoryId !== review.repositoryId ||
    remote.repository !== review.repository ||
    remote.commitSha !== review.commitSha ||
    remote.blobSha !== review.blobSha
  )
    throw new GitHubImportError(stale);
  return resolveGithubRef(token, review);
}

export class GithubRefChanged extends GitHubImportError {}

export async function resolveGithubRef(
  token: string,
  review: Pick<Source, "repository" | "repositoryId" | "branch" | "commitSha">,
) {
  const [owner, name] = review.repository.split("/");
  const data = (await graphql(
    token,
    `
      query PublishingBranch($owner: String!, $name: String!, $ref: String!) {
        repository(owner: $owner, name: $name) {
          databaseId
          ref(qualifiedName: $ref) {
            id
            target {
              oid
            }
          }
        }
      }
    `,
    { owner, name, ref: "refs/heads/" + review.branch },
  )) as {
    repository?: {
      databaseId: number;
      ref?: { id: string; target?: { oid: string } };
    };
  };
  const repo = data.repository;
  if (
    String(repo?.databaseId) !== review.repositoryId ||
    repo?.ref?.target?.oid !== review.commitSha ||
    typeof repo.ref.id !== "string" ||
    !repo.ref.id
  )
    throw new GithubRefChanged(stale);
  return repo.ref.id;
}

export async function commitReviewedDraft(
  token: string,
  review: Review,
  refId: string,
  local: string,
) {
  if (
    review.expires <= Date.now() ||
    review.draft !== fingerprint(local) ||
    review.credential !== fingerprint(token)
  )
    throw new GitHubImportError(stale);
  return commitGithubFile(token, review, refId, local);
}

export async function commitGithubFile(
  token: string,
  review: Source,
  refId: string,
  local: string,
) {
  try {
    // GitHub rejects the mutation atomically if the branch moves in the
    // interval after checkBranch. Never retry an ambiguous remote write.
    const data = (await graphql(
      token,
      `
        mutation PublishMarkdown(
          $input: CreateCommitOnBranchInput!
          $path: String!
        ) {
          createCommitOnBranch(input: $input) {
            commit {
              oid
              file(path: $path) {
                oid
              }
            }
          }
        }
      `,
      {
        input: {
          branch: { id: refId },
          expectedHeadOid: review.commitSha,
          message: {
            headline:
              review.blobSha === null
                ? "Create Markdown from Editora"
                : "Update Markdown from Editora",
          },
          fileChanges: {
            additions: [
              {
                path: review.path,
                contents: Buffer.from(local).toString("base64"),
              },
            ],
          },
        },
        path: review.path,
      },
    )) as {
      createCommitOnBranch?: {
        commit?: { oid: string; file?: { oid: string } };
      };
    };
    const commit = data.createCommitOnBranch?.commit;
    const valid = (sha?: string): sha is string =>
      typeof sha === "string" && /^[a-f0-9]{40}$/.test(sha);
    if (
      !valid(commit?.oid) ||
      !valid(commit.file?.oid) ||
      commit.oid === review.commitSha ||
      commit.file.oid === review.blobSha
    )
      throw new Error();
    return { commitSha: commit.oid, blobSha: commit.file.oid };
  } catch {
    throw new GitHubImportError(uncertain);
  }
}
