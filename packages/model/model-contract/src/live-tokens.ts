/** An estimate, not a count: a live profile has no meter, so a text is a token for every three UTF-8 bytes, rounded up. */
export function estimateLiveTokens(text: string): number {
  return Math.ceil(new TextEncoder().encode(text).length / 3)
}
