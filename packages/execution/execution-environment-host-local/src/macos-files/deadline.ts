const now = () =>
  /* wall-clock: operation-timing -- End the wait for a name or for room at its bound. */ performance.now()

/** How much is left of so long a time, counted from here. */
export function deadline(ms: number): () => number {
  const until = now() + ms
  return () => Math.max(0, until - now())
}
