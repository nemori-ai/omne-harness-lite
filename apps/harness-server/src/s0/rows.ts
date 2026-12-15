import { z } from 'zod'
import snapshot from './aa-rows.json' with { type: 'json' }
import type { RowId, ServiceName, Visibility } from '../types.ts'

const rowKey = z.string().regex(/^[a-z0-9][a-z0-9-]*$/)

const LocalityStateSchema = z.strictObject({
  name: z.string().min(1),
  kind: z.enum(['视图', '活体', '作业', '信号', '上限', '进程自己的', '固定的']),
  scope: z.enum(['会话', '槽', '租户', '系统', '登录', '整机', '进程']),
  scenario: z.string().min(1),
})

const SnapshotSchema = z.strictObject({
  source: z.string(),
  rows: z.array(rowKey).refine(rows => new Set(rows).size === rows.length, 'duplicate row id'),
  trusted: z.array(z.strictObject({ row: rowKey, names: z.array(z.string()).min(1) })).nullable(),
  locality: z
    .array(z.strictObject({ row: rowKey, states: z.array(LocalityStateSchema) }))
    .optional(),
})

const parsed = SnapshotSchema.parse(snapshot)
for (const entry of parsed.trusted ?? []) {
  if (!parsed.rows.includes(entry.row)) throw new Error(`trusted row "${entry.row}" is not a row`)
}

/** Row ids in AA order. AA owns them; this list is regenerated, never edited. */
export const rowIds: readonly RowId[] = parsed.rows.map(id => id as RowId)

export const trustedScopes: readonly Readonly<{ row: RowId; names: readonly string[] }>[] = (
  parsed.trusted ?? []
).map(entry => ({ row: entry.row as RowId, names: entry.names }))

export const visibility: Visibility = new Map<RowId, readonly ServiceName[]>(
  trustedScopes.map(scope => [scope.row, scope.names.map(name => `s0.${name}`)]),
)
