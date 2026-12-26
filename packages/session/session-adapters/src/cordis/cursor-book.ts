import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import type { GuidanceHistory } from './guidance-history.ts'

const CURSORS_PER_SESSION = 16
const SIZES_PER_SESSION = 65536
export class CursorBook {
  readonly key: string
  readonly epoch: string
  guidance?: { partition: string; window: GuidanceHistory }
  readonly tokens = new Map<bigint, string>()
  private readonly sizes = new Map<bigint, number>()

  constructor(key: string, epoch: string) {
    this.key = key
    this.epoch = epoch
  }

  reach(after: bigint): Reach {
    let best = 0n
    for (const row of this.tokens.keys()) if (row <= after && row > best) best = row
    return { position: best, token: best === 0n ? null : (this.tokens.get(best) ?? null) }
  }

  span(from: bigint, to: bigint): number | undefined {
    let total = 0
    for (let row = from + 1n; row <= to; row++) {
      const size = this.sizes.get(row)
      if (size === undefined) return undefined
      total += size
    }
    return Math.max(1, total)
  }

  size(row: bigint, bytes: number): void {
    this.sizes.set(row, bytes)
    while (this.sizes.size > SIZES_PER_SESSION) dropLowest(this.sizes)
  }

  remember(row: bigint, token: string): void {
    this.tokens.set(row, token)
    while (this.tokens.size > CURSORS_PER_SESSION) dropLowest(this.tokens, row)
  }
}

function dropLowest(map: Map<bigint, unknown>, keep?: bigint): void {
  let lowest: bigint | undefined
  for (const row of map.keys())
    if (row !== keep && (lowest === undefined || row < lowest)) lowest = row
  if (lowest !== undefined) map.delete(lowest)
}

type Reach = Readonly<{ position: bigint; token: string | null }>

export function cursorKey(tenant: TenantId, session: SessionId): string {
  const text = tenantCodec.encode(tenant)
  return `${text.ok ? text.value : ''}\u0000${session}`
}
