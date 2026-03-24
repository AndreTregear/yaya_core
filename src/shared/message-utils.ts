/**
 * Split a long message into chunks at paragraph/word boundaries.
 * Prefers splitting at newlines, falls back to word boundaries,
 * and as a last resort splits at maxLen.
 */
export function splitMessage(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > 0) {
    if (remaining.length <= maxLen) {
      chunks.push(remaining);
      break;
    }
    // Try to split at a newline first
    let splitAt = remaining.lastIndexOf('\n', maxLen);
    // If no good newline, try a space
    if (splitAt < maxLen / 2) {
      splitAt = remaining.lastIndexOf(' ', maxLen);
    }
    // If still no good boundary, hard-split
    if (splitAt <= 0) splitAt = maxLen;
    chunks.push(remaining.substring(0, splitAt));
    remaining = remaining.substring(splitAt).trim();
  }
  return chunks;
}
