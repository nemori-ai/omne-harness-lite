import { canonicalRecordText } from '@omne-harness/canonical-json/record'
import { officialPluginRows } from './official-plugins.ts'
import { ConfigError, distributionSchema, operatorSchema, parseBoundary } from './config-schema.ts'
import {
  isDirectoryRow,
  type LayerSource,
  type OperatorOp,
  type PluginRow,
  type Role,
  type RowId,
  type TreeRow,
} from './types.ts'

/** A parsed row keeps `roles` off the object when it named none, as the tree type promises. */
type ParsedRow = Readonly<{
  id: RowId
  plugin: string
  config: unknown
  roles?: readonly Role[] | undefined
}>

function rowOf(parsed: ParsedRow, source: LayerSource): PluginRow {
  return {
    id: parsed.id,
    plugin: parsed.plugin,
    config: parsed.config,
    source,
    ...(parsed.roles === undefined ? {} : { roles: parsed.roles }),
  }
}

export type DisabledRow = Readonly<{ id: RowId; source: 'operator' }>

export type ResolvedTree = Readonly<{
  rows: readonly TreeRow[]
  disabled: readonly DisabledRow[]
  /** The version directories the operator named: taken without a publisher's signature. */
  named?: readonly string[]
}>

function unknownTarget(op: OperatorOp, target: RowId): ConfigError {
  return new ConfigError(
    'unknown-target',
    `operator ${op.kind}: target row "${target}" does not exist`,
  )
}

export function applyOperatorOps(
  distributionRows: readonly TreeRow[],
  ops: readonly OperatorOp[],
): ResolvedTree {
  let rows = [...distributionRows]
  const disabled: DisabledRow[] = []
  const usedIds = new Set(rows.map(r => r.id))

  for (const op of ops) {
    const target = op.kind === 'insert' ? op.after : op.id
    const index = rows.findIndex(r => r.id === target)
    const current = rows[index]
    if (current === undefined) throw unknownTarget(op, target)

    switch (op.kind) {
      case 'replace':
        rows[index] = { ...current, config: op.config, source: 'operator' }
        break
      case 'disable':
        rows = rows.filter((_, i) => i !== index)
        disabled.push({ id: current.id, source: 'operator' })
        break
      case 'insert': {
        if (usedIds.has(op.row.id)) {
          throw new ConfigError(
            'duplicate-row-id',
            `operator insert: row id "${op.row.id}" already exists`,
          )
        }
        usedIds.add(op.row.id)
        rows.splice(index + 1, 0, { ...op.row, source: 'operator' })
        break
      }
    }
  }
  return { rows, disabled }
}

export function loadTree(
  distributionInput: unknown,
  operatorInput: unknown,
  pluginAllowlist: readonly string[],
): ResolvedTree {
  const distribution = parseBoundary(distributionSchema(pluginAllowlist), distributionInput)
  const operator =
    operatorInput === undefined
      ? { ops: [] }
      : parseBoundary(operatorSchema(pluginAllowlist), operatorInput)
  const official = distribution.officialPlugins === true ? officialPluginRows : []
  const rows: TreeRow[] = [...distribution.rows, ...official].map(row => rowOf(row, 'distribution'))
  const tree = applyOperatorOps(rows, operator.ops as readonly OperatorOp[])
  const external = tree.rows.filter(isDirectoryRow).map(row => row.directory)
  const listed = 'versionDirectories' in operator ? operator.versionDirectories : undefined
  return listed === undefined && external.length === 0
    ? tree
    : { ...tree, named: [...(listed ?? []), ...external] }
}

const UNDEF_AS_NULL = { undefinedAsNull: true } as const

export function printTree(tree: ResolvedTree): string {
  const lines = tree.rows.map(
    (row, index) =>
      `${index} ${row.id} ${isDirectoryRow(row) ? `directory=${row.directory}` : `plugin=${row.plugin}`} source=${row.source} config=${canonicalRecordText(row.config, UNDEF_AS_NULL)}`,
  )
  for (const row of tree.disabled) lines.push(`- ${row.id} disabled source=${row.source}`)
  return `${lines.join('\n')}\n`
}
