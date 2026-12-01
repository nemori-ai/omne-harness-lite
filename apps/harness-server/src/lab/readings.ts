import { SESSION_ENTRY_KINDS } from '@omne-harness/session-contract'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import type { StorageReadings } from '@omne-harness/sql-contract'
import { storageHostKey } from '@omne-harness/sql-contract/cordis'
import type { StorageHostAdapter } from '../entry/storage-host.ts'
import { serveVisibility } from '../profile.ts'
import { defineRow } from '../row.ts'
import type { RowId, ServiceName, Visibility } from '../types.ts'

export const LAB_READINGS_ROW = { id: 'lab-readings', plugin: 'labReadings', config: {} } as const

/** What the rows of the release see, and the storage host for the row that reads its counts. */
export const labVisibility: Visibility = new Map([
  ...serveVisibility,
  [LAB_READINGS_ROW.id as RowId, [storageHostKey as ServiceName]],
])

const STORAGE_ROW = 'storage'

const counting = (config: unknown): object => ({
  ...(typeof config === 'object' ? config : null),
  statementReadings: true,
})

const isStorage = (item: unknown): item is Readonly<Record<string, unknown>> =>
  typeof item === 'object' && item !== null && 'id' in item && item.id === STORAGE_ROW

/**
 * The lab has its storage count statements, whichever layer gives the storage its config: the row of the release,
 * and an operator layer that replaces that config whole. Every other row and op stays as it is.
 */
export function withStatementReadings<
  I extends Readonly<{ distribution: unknown; operator?: unknown }>,
>(inputs: I): I {
  const distribution = inputs.distribution as { rows?: readonly unknown[] }
  const rows = (distribution.rows ?? []).map(row =>
    isStorage(row) ? { ...row, config: counting(row['config']) } : row,
  )
  const operator = inputs.operator as { ops?: readonly unknown[] } | undefined
  const ops = operator?.ops?.map(op =>
    isStorage(op) && op['kind'] === 'replace' ? { ...op, config: counting(op['config']) } : op,
  )
  return {
    ...inputs,
    distribution: { ...distribution, rows },
    ...(operator === undefined || ops === undefined ? {} : { operator: { ...operator, ops } }),
  }
}

/** What the storage of this run counted so far; null while the tree has no storage host. */
export type ReadingsSource = { read: (() => StorageReadings) | null }

/** Only in the lab assembly: hands the readings of the storage to whoever drives the run. */
export const labReadingsRow = (source: ReadingsSource) =>
  defineRow({
    row: LAB_READINGS_ROW.id,
    implementation: 'contract-double',
    manifest: { provides: [], injects: [storageHostKey], sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin: {
      inject: [storageHostKey],
      apply(ctx: Context) {
        const host = ctx.get(storageHostKey) as StorageHostAdapter
        ctx.effect(() => {
          source.read = () => host.readings()
          return () => {
            source.read = null
          }
        })
      },
    },
  })

export type StepLine = Readonly<{
  kind: 'lab-step'
  request: number
  path: string
  requestBytes: number
  homeBytes: number
  requestDigest: string
  step: number | null
  gatewayMs: number
  storage: StorageReadings | null
}>

/** The line a model request leaves as it arrives: which request, what it carried, what the gateway had spent on the ones before, what the storage had counted. */
export function stepLine(
  request: Readonly<{ index: number; rawBody: string; path: string; answeredMs?: number }>,
  source: ReadingsSource,
  step: number | null = null,
  home: string = homedir(),
): StepLine {
  return {
    kind: 'lab-step',
    request: request.index + 1,
    path: request.path,
    requestBytes: Buffer.byteLength(request.rawBody),
    homeBytes: (request.rawBody.split(home).length - 1) * Buffer.byteLength(home),
    requestDigest: `sha256:${createHash('sha256').update(request.rawBody).digest('hex')}`,
    step,
    gatewayMs: request.answeredMs ?? 0,
    storage: source.read?.() ?? null,
  }
}

export type StorageLine =
  | Readonly<{ kind: 'lab-storage'; ok: true; storage: StorageReadings }>
  | Readonly<{ kind: 'lab-storage'; ok: false; error: string }>

export const storageLine = (source: ReadingsSource): StorageLine =>
  source.read === null
    ? { kind: 'lab-storage', ok: false, error: 'the storage is not up' }
    : { kind: 'lab-storage', ok: true, storage: source.read() }

export type EntryKindsLine = Readonly<{ kind: 'lab-entry-kinds'; kinds: readonly string[] }>

export const entryKindsLine = (): EntryKindsLine => ({
  kind: 'lab-entry-kinds',
  kinds: [...SESSION_ENTRY_KINDS].sort(),
})
