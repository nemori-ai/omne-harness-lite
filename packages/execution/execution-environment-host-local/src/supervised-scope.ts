import { createHash } from 'node:crypto'
import type { ManagedResource } from '@omne-harness/execution-environment-contract'
import type { ScopeRef } from '@omne-harness/runtime-context-contract'

export type ScopeCoordinate = Readonly<{ unit: string; bootId: string }>

export type ScopeShow = Readonly<{ loadState: string; activeState: string }>

export type StopStatus = 'confirmed' | 'unconfirmed'

export type StopReading = Readonly<{ status: StopStatus; show?: ScopeShow }>

export type MembersReading =
  | Readonly<{ kind: 'members'; pids: readonly number[]; directory: string }>
  | Readonly<{ kind: 'gone'; show: ScopeShow }>
  | Readonly<{ kind: 'unreadable'; show?: ScopeShow }>

export function scopeDigest(scope: ScopeRef): string {
  return createHash('sha256').update(scope.ref).digest('hex').slice(0, 32)
}

export function scopeReference(coordinate: ScopeCoordinate): ManagedResource['reference'] {
  return {
    kind: 'object',
    entries: [
      { key: 'unit', value: { kind: 'string', value: coordinate.unit } },
      { key: 'bootId', value: { kind: 'string', value: coordinate.bootId } },
    ],
  }
}
