export type MentionSummary = {
  /** The comment message ID doubles as the recipient's notification ID. */
  id: string;
  documentId: string;
  threadId: string;
  title: string;
  authorName: string;
  body: string;
  createdAt: Date;
  read: boolean;
};
