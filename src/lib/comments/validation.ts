import { decodeRelativePosition, encodeRelativePosition } from "yjs";
import {
  MAX_ANCHOR_LENGTH,
  MAX_MESSAGE_LENGTH,
  MAX_QUOTE_LENGTH,
  type CommentAnchor,
} from "./types";

export class CommentInputError extends Error {}

function validPosition(value: unknown): boolean {
  if (typeof value !== "string" || !value || value.length > MAX_ANCHOR_LENGTH) return false;
  try {
    const position = decodeRelativePosition(Buffer.from(value, "base64"));
    // Only the editor fragment is a valid named root. Round-tripping rejects
    // ignored trailing bytes, malformed base64 and invalid position tags.
    if (position.tname !== null && position.tname !== "default") return false;
    return Buffer.from(encodeRelativePosition(position)).toString("base64") === value;
  } catch {
    return false;
  }
}

export function validateAnchor(anchor: CommentAnchor) {
  if (
    !anchor ||
    typeof anchor.quote !== "string" ||
    !anchor.quote.trim() ||
    anchor.quote.includes("\0") ||
    anchor.quote.length > MAX_QUOTE_LENGTH
  ) {
    throw new CommentInputError(
      `Select between 1 and ${MAX_QUOTE_LENGTH} characters to comment.`,
    );
  }
  const { start, end } = anchor;
  if (start === null && end === null) return;
  if (!validPosition(start) || !validPosition(end)) {
    throw new CommentInputError("Select the text again to attach your comment.");
  }
}

export function messageBody(value: unknown) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.includes("\0") ||
    value.length > MAX_MESSAGE_LENGTH
  ) {
    throw new CommentInputError(`Enter a comment of up to ${MAX_MESSAGE_LENGTH} characters.`);
  }
  return value.trim();
}
