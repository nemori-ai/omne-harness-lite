import { ConfigError, distributionSchema, operatorSchema, parseBoundary } from './config-schema.ts'
import { isDirectoryRow, type LayerSource, type OperatorOp, type PluginRow, type Role, type RowId, type TreeRow } from './types.ts'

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

type ParsedOp =
  | Readonly<{ kind: 'replace'; id: RowId; config: unknown }>
  | Readonly<{ kind: 'disable'; id: RowId }>
  | Readonly<{ kind: 'insert'; after: RowId; row: ParsedRow }>

function opOf(op: ParsedOp): OperatorOp {
  return op.kind === 'insert' ? { ...op, row: rowOf(op.row, 'distribution') } : op
}

export type DisabledRow = Readonly<{ id: RowId; source: 'operator' }>

/** How the release is assembled: one process, or a daemon over a storage service and workers. */
export type AssemblyProfile = 'single' | 'daemon'

export type ResolvedTree = Readonly<{
  rows: readonly TreeRow[]
  disabled: readonly DisabledRow[]
  /** Absent: the single profile, which is what every distribution meant before roles existed. */
  profile?: AssemblyProfile
  /** The version directories the operator named: taken without a publisher's signature. */
  named?: readonly string[]
}>

/** The profile a distribution declares, before its rows are validated: absent means single. */
export function declaredProfile(input: unknown): AssemblyProfile {
  if (typeof input !== 'object' || input === null) return 'single'
  const profile = (input as { profile?: unknown }).profile
  return profile === 'daemon' ? 'daemon' : 'single'
}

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
  const rows: TreeRow[] = distribution.rows.map(row => rowOf(row, 'distribution'))
  const tree = applyOperatorOps(rows, operator.ops.map(opOf))
  const external = tree.rows.filter(isDirectoryRow).map(row => row.directory)
  const listed = 'versionDirectories' in operator ? operator.versionDirectories : undefined
  const profile = distribution.profile ?? 'single'
  return listed === undefined && external.length === 0
    ? { ...tree, profile }
    : { ...tree, profile, named: [...(listed ?? []), ...external] }
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value)
}

export function printTree(tree: ResolvedTree): string {
  const lines = tree.rows.map(
    (row, index) =>
      `${index} ${row.id} ${isDirectoryRow(row) ? `directory=${row.directory}` : `plugin=${row.plugin}`} source=${row.source} config=${canonicalJson(row.config)}`,
  )
  for (const row of tree.disabled) lines.push(`- ${row.id} disabled source=${row.source}`)
  return `${lines.join('\n')}\n`
}
