import type { TiktokenExecutorLimits } from './executor-types.ts'
import {
  loadNativeTokenizerBinding,
  type NativePieceCacheInstance,
  type NativeTokenizerBinding,
} from './native-operator.ts'
import { PieceCache, type CacheStats, type PieceCachePort } from './piece-cache.ts'
import type { WorkerTokenizerOptions } from './tokenizer.ts'

export class NativePieceCachePort implements PieceCachePort {
  readonly native: NativePieceCacheInstance

  constructor(native: NativePieceCacheInstance) {
    this.native = native
  }

  peek(lease: number, piece: string): number | undefined {
    const hit = this.native.peek(lease, piece)
    return hit === null ? undefined : hit
  }

  recordMiss(lease: number, piece: string, tokens: number): void {
    this.native.recordMiss(lease, piece, tokens)
  }

  count(lease: number, piece: string, calculate: () => number): number {
    const hit = this.peek(lease, piece)
    if (hit !== undefined) return hit
    const tokens = calculate()
    this.recordMiss(lease, piece, tokens)
    return tokens
  }

  clear(lease: number): void {
    this.native.clearLease(lease)
  }

  snapshot(): CacheStats {
    const stats = this.native.cacheStats()
    return {
      cacheBytes: stats.cacheBytes,
      cacheEntries: stats.cacheEntries,
      pieceHits: stats.pieceHits,
      pieceMisses: stats.pieceMisses,
    }
  }
}

export type WorkerCacheContext = Readonly<{
  cache: PieceCachePort
  options: WorkerTokenizerOptions
}>

function nativeCacheOf(
  binding: NativeTokenizerBinding | null,
  limits: TiktokenExecutorLimits,
): NativePieceCacheInstance | undefined {
  if (binding?.NativePieceCache === undefined) return undefined
  try {
    return new binding.NativePieceCache(
      limits.maxCacheBytes,
      limits.maxCacheEntries,
      limits.maxLeaseCacheBytes,
      limits.maxLeaseCacheEntries,
      limits.maxPieceBytes,
    )
  } catch {
    return undefined
  }
}

export function createWorkerCacheContext(
  limits: TiktokenExecutorLimits,
  binding: NativeTokenizerBinding | null = loadNativeTokenizerBinding(),
): WorkerCacheContext {
  const nativeCache = nativeCacheOf(binding, limits)
  return {
    cache:
      nativeCache === undefined ? new PieceCache(limits) : new NativePieceCachePort(nativeCache),
    options: {
      binding,
      ...(nativeCache === undefined ? {} : { nativeCache }),
    },
  }
}
