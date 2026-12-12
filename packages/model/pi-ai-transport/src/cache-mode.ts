/** How the upstream of a record caches; the same three for every engine. An automatic one keeps a request for `lifetime` seconds after its last use, null where that was not measured. */
export type CacheMode =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'automatic'; lifetime: string | null }>
  | Readonly<{ kind: 'explicit'; ttl: '5m' | '1h' }>

/** What a binding tells of it: the lifetime of an automatic record, and nothing for the other two. */
export const keptOf = (cache: CacheMode): Readonly<{ kept?: string | null }> =>
  cache.kind === 'automatic' ? { kept: cache.lifetime } : {}
