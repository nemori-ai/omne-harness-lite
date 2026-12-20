import snapshot from './aa-rows.json' with { type: 'json' }
import type { RowId, ServiceName, Visibility } from '../types.ts'

const ROW_KEY = /^[a-z0-9][a-z0-9-]*$/
const KINDS = new Set(['视图', '活体', '作业', '信号', '上限', '进程自己的', '固定的'])
const SCOPES = new Set(['会话', '槽', '租户', '系统', '登录', '整机', '进程'])

type TrustedScope = Readonly<{ row: RowId; names: readonly string[] }>

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validateSnapshot(raw: unknown): Readonly<{
  rows: readonly RowId[]
  trusted: readonly TrustedScope[]
}> {
  if (!isPlainRecord(raw) || typeof raw['source'] !== 'string' || !Array.isArray(raw['rows']))
    throw new Error('aa-rows.json: invalid snapshot root')
  const allowedKeys = new Set(['source', 'rows', 'trusted', 'locality'])
  for (const key of Object.keys(raw))
    if (!allowedKeys.has(key)) throw new Error(`aa-rows.json: unexpected key "${key}"`)

  const seenRows = new Set<string>()
  const rows: RowId[] = []
  for (const item of raw['rows']) {
    if (typeof item !== 'string' || !ROW_KEY.test(item))
      throw new Error(`aa-rows.json: invalid row key "${String(item)}"`)
    if (seenRows.has(item)) throw new Error('duplicate row id')
    seenRows.add(item)
    rows.push(item as RowId)
  }

  const trusted: TrustedScope[] = []
  const rawTrusted = raw['trusted']
  if (rawTrusted !== null) {
    if (!Array.isArray(rawTrusted)) throw new Error('aa-rows.json: invalid trusted table')
    for (const entry of rawTrusted) {
      if (
        !isPlainRecord(entry) ||
        Object.keys(entry).length !== 2 ||
        typeof entry['row'] !== 'string' ||
        !ROW_KEY.test(entry['row']) ||
        !Array.isArray(entry['names']) ||
        entry['names'].length === 0 ||
        !entry['names'].every(name => typeof name === 'string')
      )
        throw new Error('aa-rows.json: invalid trusted entry')
      if (!seenRows.has(entry['row'])) throw new Error(`trusted row "${entry['row']}" is not a row`)
      trusted.push({ row: entry['row'] as RowId, names: entry['names'] as readonly string[] })
    }
  }

  const rawLocality = raw['locality']
  if (rawLocality !== undefined) {
    if (!Array.isArray(rawLocality)) throw new Error('aa-rows.json: invalid locality table')
    for (const entry of rawLocality) {
      if (
        !isPlainRecord(entry) ||
        Object.keys(entry).length !== 2 ||
        typeof entry['row'] !== 'string' ||
        !ROW_KEY.test(entry['row']) ||
        !Array.isArray(entry['states'])
      )
        throw new Error('aa-rows.json: invalid locality entry')
      for (const state of entry['states']) {
        if (
          !isPlainRecord(state) ||
          Object.keys(state).length !== 4 ||
          typeof state['name'] !== 'string' ||
          state['name'].length === 0 ||
          typeof state['kind'] !== 'string' ||
          !KINDS.has(state['kind']) ||
          typeof state['scope'] !== 'string' ||
          !SCOPES.has(state['scope']) ||
          typeof state['scenario'] !== 'string' ||
          state['scenario'].length === 0
        )
          throw new Error('aa-rows.json: invalid locality state')
      }
    }
  }

  return { rows, trusted }
}

const parsed = validateSnapshot(snapshot)

export const rowIds: readonly RowId[] = parsed.rows

export const trustedScopes: readonly TrustedScope[] = parsed.trusted

export const visibility: Visibility = new Map<RowId, readonly ServiceName[]>(
  trustedScopes.map(scope => [scope.row, scope.names.map(name => `s0.${name}`)]),
)
