/** An entry that carries a request key: what was meant, and the call it led to (null until the call is made). */
export type Requested = Readonly<{ request: string; intent: string; call: string | null }>

export type RequestResult =
  | Readonly<{ kind: 'new' }>
  | Readonly<{ kind: 'same'; call: string | null }>
  | Readonly<{ kind: 'conflict' }>

/** One request key is one call: the same key with the same intent recalls it, with another intent it is a conflict. */
export function decideRequest(
  entries: readonly Requested[],
  request: string,
  intent: string,
): RequestResult {
  const hit = entries.find(entry => entry.request === request)
  if (hit === undefined) return { kind: 'new' }
  return hit.intent === intent ? { kind: 'same', call: hit.call } : { kind: 'conflict' }
}

/** The intent of a request in one canonical text: object keys in order, so two spellings of one input are one intent. */
export function canonicalIntent(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : inner,
  )
}
