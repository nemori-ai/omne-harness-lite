import { DECLARED_CHANGES, EFFORT_CHANGED, OWN_CHANGES } from '@omne-harness/model-contract'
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
import type { WireShape } from './model-gateway/cache.ts'

export const LAB_READINGS_ROW = {
  id: 'lab-readings',
  plugin: 'labReadings',
  config: {},
  roles: ['storage', 'worker'],
} as const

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
  wire?: WireShape
  maxTokens?: number
}>

const CAPS = ['max_tokens', 'max_output_tokens', 'max_completion_tokens'] as const

function maxTokensOf(rawBody: string): number | undefined {
  try {
    const body = JSON.parse(rawBody) as Readonly<Record<string, unknown>>
    const cap = CAPS.map(name => body[name]).find(value => typeof value === 'number')
    return typeof cap === 'number' ? cap : undefined
  } catch {
    return undefined
  }
}

/** The line a model request leaves as it arrives: which request, what it carried, what the gateway had spent on the ones before, what the storage had counted. */
export function stepLine(
  request: Readonly<{
    index: number
    rawBody: string
    path: string
    answeredMs?: number
    wire?: WireShape
  }>,
  source: ReadingsSource,
  step: number | null = null,
  home: string = homedir(),
): StepLine {
  const cap = maxTokensOf(request.rawBody)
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
    ...(request.wire === undefined ? {} : { wire: request.wire }),
    ...(cap === undefined ? {} : { maxTokens: cap }),
  }
}

export type ReadNow = () => Promise<StorageReadings | null>

/** The storage readings of a step line; reading them holds the model's answer back until every process answered. */
export const stepReadings = (carried: boolean, read: ReadNow): ReadNow =>
  carried ? read : () => Promise.resolve(null)

export type StorageLine =
  | Readonly<{ kind: 'lab-storage'; ok: true; storage: StorageReadings }>
  | Readonly<{ kind: 'lab-storage'; ok: false; error: string }>

export const storageLine = (source: ReadingsSource): StorageLine =>
  source.read === null
    ? { kind: 'lab-storage', ok: false, error: 'the storage is not up' }
    : { kind: 'lab-storage', ok: true, storage: source.read() }

export function everyStorage(told: readonly unknown[]): StorageLine {
  const parts: StorageReadings[] = []
  for (const [index, line] of told.entries()) {
    const answered = line as StorageLine | undefined
    if (answered?.kind !== 'lab-storage')
      return {
        kind: 'lab-storage',
        ok: false,
        error: `process ${String(index + 1)} of the daemon did not answer`,
      }
    if (!answered.ok) return answered
    parts.push(answered.storage)
  }
  return {
    kind: 'lab-storage',
    ok: true,
    storage: {
      reads: parts.flatMap(part => part.reads),
      commits: parts.flatMap(part => part.commits),
      participants: parts.flatMap(part => part.participants),
      queries: parts.flatMap(part => part.queries),
      syncs: parts.flatMap(part => part.syncs),
      ...joined(
        parts.map(part => part.statements),
        statements => ({ statements }),
      ),
      ...joined(
        parts.map(part => part.writers),
        writers => ({ writers }),
      ),
      ...joined(
        parts.map(part => part.readers),
        readers => ({ readers }),
      ),
    },
  }
}

function joined<T, R>(
  lists: readonly (readonly T[] | undefined)[],
  named: (rows: T[]) => R,
): R | object {
  return lists.some(list => list !== undefined) ? named(lists.flatMap(list => list ?? [])) : {}
}

export type EntryKindsLine = Readonly<{ kind: 'lab-entry-kinds'; kinds: readonly string[] }>

export const entryKindsLine = (): EntryKindsLine => ({
  kind: 'lab-entry-kinds',
  kinds: [...SESSION_ENTRY_KINDS].sort(),
})

export type CacheReasonsLine = Readonly<{ kind: 'lab-cache-reasons'; reasons: readonly string[] }>

/** Every reason the product can give for a request to read less of the cache than the one before it left. */
export const cacheReasonsLine = (): CacheReasonsLine => ({
  kind: 'lab-cache-reasons',
  reasons: [...DECLARED_CHANGES, ...OWN_CHANGES, EFFORT_CHANGED, 'expired'],
})
