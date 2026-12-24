import { blobDigest, canonicalText } from './codec.ts'

export type FrozenHistory = Readonly<{
  epoch: string
  origin: string
  upper: string
  base: unknown
  logOrder: readonly string[]
  barriers: readonly string[]
  protected: readonly string[]
  entries: readonly Readonly<{ ref: string; sequence: string; message: string }>[]
}>

/** What is sent to ask whether a frozen history is still the one in the log: one size, however long the history is. */
export type FrozenHistoryClaim = Readonly<{ epoch: string; digest: string }>

export function frozenHistoryClaim(history: FrozenHistory): FrozenHistoryClaim {
  const { epoch, origin, upper, base, logOrder, barriers } = history
  const entries = history.entries.map(({ ref, sequence, message }) => ({ ref, sequence, message }))
  const content = {
    origin,
    upper,
    base,
    logOrder,
    barriers,
    protected: history.protected,
    entries,
  }
  return { epoch, digest: blobDigest(canonicalText(content)) }
}
