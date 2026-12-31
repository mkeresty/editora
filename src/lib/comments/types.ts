export const MAX_ANCHOR_LENGTH = 2048;
export const MAX_QUOTE_LENGTH = 1000;
export const MAX_MESSAGE_LENGTH = 4000;

export type CommentAnchor = {
  quote: string;
  /** Standard base64 of Y.encodeRelativePosition, or both null in solo mode. */
  start: string | null;
  end: string | null;
};

export type ThreadMessage = {
  id: string;
  authorName: string;
  mentionedName?: string | null;
  body: string;
  createdAt: Date;
};

export type Thread = {
  id: string;
  anchor: CommentAnchor;
  resolved: boolean;
  messages: ThreadMessage[];
};

export type CommentResult<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };
