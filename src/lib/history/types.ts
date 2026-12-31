export type VersionSummary = {
  id: string;
  versionNumber: number;
  title: string;
  createdAt: Date;
  authorName: string;
};

export type VersionDetail = VersionSummary & { contentMd: string };
export type DocumentState = Pick<VersionDetail, "title" | "contentMd">;

export type HistoryResult<T> = ({ ok: true } & T) | { ok: false; error: string };

export type VersionPage = { versions: VersionSummary[]; hasMore: boolean };
