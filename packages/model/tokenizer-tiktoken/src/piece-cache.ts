import type { TiktokenExecutorLimits } from './executor-types.ts'

type Entry = Readonly<{ lease: number; piece: string; tokens: number; bytes: number }>
type LeaseCache = { entries: Map<string, Entry>; bytes: number }
export type CacheStats = Readonly<{
  cacheBytes: number
  cacheEntries: number
  pieceHits: number
  pieceMisses: number
}>

export interface PieceCachePort {
  peek(lease: number, piece: string): number | undefined
  recordMiss(lease: number, piece: string, tokens: number): void
  count(lease: number, piece: string, calculate: () => number): number
  clear(lease: number): void
  snapshot(): CacheStats
}

export class PieceCache implements PieceCachePort {
  private readonly leases = new Map<number, LeaseCache>()
  private readonly entries = new Set<Entry>()
  private bytes = 0
  private hits = 0
  private misses = 0

  private readonly limits: TiktokenExecutorLimits

  constructor(limits: TiktokenExecutorLimits) {
    this.limits = limits
  }

  peek(lease: number, piece: string): number | undefined {
    const cache = this.leases.get(lease)
    const found = cache?.entries.get(piece)
    if (found === undefined) return undefined
    this.hits++
    this.entries.delete(found)
    this.entries.add(found)
    cache?.entries.delete(piece)
    cache?.entries.set(piece, found)
    return found.tokens
  }

  recordMiss(lease: number, piece: string, tokens: number): void {
    this.misses++
    const bytes = piece.length * 2 + 256
    if (!this.canStore(bytes)) return
    let cache = this.leases.get(lease)
    if (cache === undefined) {
      cache = { entries: new Map(), bytes: 0 }
      this.leases.set(lease, cache)
    }
    this.evict(cache, bytes)
    piece = Buffer.from(piece, 'utf16le').toString('utf16le')
    const entry = { lease, piece, tokens, bytes }
    cache.entries.set(piece, entry)
    cache.bytes += bytes
    this.bytes += bytes
    this.entries.add(entry)
  }

  count(lease: number, piece: string, calculate: () => number): number {
    const cached = this.peek(lease, piece)
    if (cached !== undefined) return cached
    const tokens = calculate()
    this.recordMiss(lease, piece, tokens)
    return tokens
  }

  private canStore(bytes: number): boolean {
    return (
      bytes <=
        Math.min(
          this.limits.maxPieceBytes,
          this.limits.maxLeaseCacheBytes,
          this.limits.maxCacheBytes,
        ) &&
      this.limits.maxCacheEntries > 0 &&
      this.limits.maxLeaseCacheEntries > 0
    )
  }

  private evict(cache: LeaseCache, bytes: number): void {
    while (
      cache.bytes + bytes > this.limits.maxLeaseCacheBytes ||
      cache.entries.size >= this.limits.maxLeaseCacheEntries
    ) {
      const oldest = cache.entries.values().next().value
      if (oldest === undefined) break
      this.remove(oldest)
    }
    while (
      this.bytes + bytes > this.limits.maxCacheBytes ||
      this.entries.size >= this.limits.maxCacheEntries
    ) {
      const oldest = this.entries.values().next().value
      if (oldest === undefined) break
      this.remove(oldest)
    }
  }

  clear(lease: number): void {
    const cache = this.leases.get(lease)
    if (cache === undefined) return
    for (const entry of cache.entries.values()) this.remove(entry)
    this.leases.delete(lease)
  }

  snapshot(): CacheStats {
    return {
      cacheBytes: this.bytes,
      cacheEntries: this.entries.size,
      pieceHits: this.hits,
      pieceMisses: this.misses,
    }
  }

  private remove(entry: Entry): void {
    const cache = this.leases.get(entry.lease)
    if (cache !== undefined) {
      cache.entries.delete(entry.piece)
      cache.bytes -= entry.bytes
    }
    this.entries.delete(entry)
    this.bytes -= entry.bytes
  }
}
