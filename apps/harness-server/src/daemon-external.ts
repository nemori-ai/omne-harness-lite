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

/**
 * The operator layer the daemon gives its children, with one external row added or taken away. A new
 * external row goes after the layer's last external row, or after the distribution's last row: the place a
 * local profile gives its external rows. Adding a row the layer already holds replaces it in place. Taking
 * one away moves the rows placed after it onto the row it was placed after.
 */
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
