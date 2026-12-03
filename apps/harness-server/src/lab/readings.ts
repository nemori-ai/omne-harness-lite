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

type Fields = Readonly<Record<string, unknown>>

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const counting = (item: unknown): unknown =>
  isFields(item) &&
  item['id'] === STORAGE_ROW &&
  (item['config'] === undefined || isFields(item['config']))
    ? { ...item, config: { ...item['config'], statementReadings: true } }
    : item

/** The storage counts statements, from the release row or an operator `replace`; what is malformed stays for the tree. */
export function withStatementReadings<
  I extends Readonly<{ distribution: unknown; operator?: unknown }>,
>(inputs: I): I {
  const { distribution, operator } = inputs
  return {
    ...inputs,
    ...(isFields(distribution) && Array.isArray(distribution['rows'])
      ? { distribution: { ...distribution, rows: distribution['rows'].map(counting) } }
      : {}),
    ...(isFields(operator) && Array.isArray(operator['ops'])
      ? {
          operator: {
            ...operator,
            ops: operator['ops'].map(op =>
              isFields(op) && op['kind'] === 'replace' ? counting(op) : op,
            ),
          },
        }
      : {}),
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
  settledMs: number
  storage: StorageReadings | null
}>

const QUIET_POLL_MS = 20
const QUIET_MS = 100
const QUIET_LIMIT_MS = 2000

const moved = (readings: StorageReadings): number =>
  readings.reads.reduce((sum, item) => sum + item.read, 0) +
  readings.commits.reduce((sum, item) => sum + item.committed, 0)

/** Waits until the storage has read and committed nothing for a while, so that what a step set going in the background is counted in that step; answers how long it waited. */
export async function quieted(
  source: ReadingsSource,
  wait: (ms: number) => Promise<void> = ms => new Promise(done => setTimeout(done, ms)),
  now: () => number = () => performance.now(),
): Promise<number> {
  const read = source.read
  if (read === null) return 0
  const from = now()
  let last = moved(read())
  let still = from
  while (now() - from < QUIET_LIMIT_MS) {
    await wait(QUIET_POLL_MS)
    const total = moved(read())
    if (total !== last) {
      last = total
      still = now()
    } else if (now() - still >= QUIET_MS) break
  }
  return now() - from
}

/** The line a model request leaves as it arrives: which request, what it carried, what the gateway had spent on the ones before, how long it waited for the storage to stand still, what the storage had counted. */
export function stepLine(
  request: Readonly<{ index: number; rawBody: string; path: string; answeredMs?: number }>,
  source: ReadingsSource,
  step: number | null = null,
  settledMs = 0,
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
    settledMs,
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
