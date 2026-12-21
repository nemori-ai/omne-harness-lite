import type { ExternalRequest } from './external-live.ts'

type Op = Readonly<Record<string, unknown>>
export type Layer = Readonly<{ ops: readonly Op[] }> & Readonly<Record<string, unknown>>

const rowOf = (op: Op): Readonly<Record<string, unknown>> | undefined => {
  const row = op['row']
  return op['kind'] === 'insert' && typeof row === 'object' && row !== null
    ? (row as Readonly<Record<string, unknown>>)
    : undefined
}
const externalId = (op: Op): string | undefined => {
  const row = rowOf(op)
  return row !== undefined && 'directory' in row && typeof row['id'] === 'string'
    ? row['id']
    : undefined
}

/** The operator layer with one external row added after the last one (or the release's last row), or taken
 * away; the rows placed after a removed one move onto its place. */
export function layerWith(
  layer: Layer,
  distribution: Readonly<{ rows: readonly Readonly<{ id?: unknown }>[] }>,
  request: ExternalRequest,
): Layer {
  const at = layer.ops.findIndex(op => externalId(op) === request.id)
  if (request.action === 'remove') {
    const gone = layer.ops[at]
    if (gone === undefined) return layer
    const ops = layer.ops
      .filter((_, i) => i !== at)
      .map(op => (op['after'] === request.id ? { ...op, after: gone['after'] } : op))
    return { ...layer, ops }
  }
  const row = { id: request.id, directory: request.directory, config: request.config }
  if (at >= 0) return { ...layer, ops: layer.ops.map((op, i) => (i === at ? { ...op, row } : op)) }
  const after =
    layer.ops
      .map(externalId)
      .filter(id => id !== undefined)
      .at(-1) ??
    distribution.rows
      .map(each => each.id)
      .filter(id => typeof id === 'string')
      .at(-1)
  if (typeof after !== 'string')
    throw new Error('the distribution has no row to place the external row after')
  return { ...layer, ops: [...layer.ops, { kind: 'insert', after, row }] }
}
