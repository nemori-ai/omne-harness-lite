import type { LoopNodeCatalog } from './loop-catalog.ts'
import { pathsRead, type ReadPath } from './loop-expression.ts'
import type { LoopNode } from './loop-graph.ts'
import type { LoopData } from './loop-record.ts'

type Schema = Readonly<Record<string, LoopData>>
/** A place in the answer whose fields are known: listed, or those of the schema the node writes in a field. */
type KnownPlace = Readonly<{ at: readonly string[] }> &
  (Readonly<{ fields: readonly string[] }> | Readonly<{ schema: Schema; by: string }>)

const isSchema = (value: LoopData | undefined): value is Schema =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** What is known, before the graph runs, of the answer a node leaves by this exit with. */
export function knownAnswer(
  node: LoopNode,
  exit: string,
  catalog: LoopNodeCatalog,
): readonly KnownPlace[] {
  if (node.kind !== 'call') return []
  return (catalog[node.entry]?.answers ?? []).flatMap((rule): KnownPlace[] => {
    if (rule.on !== exit) return []
    if ('fields' in rule) return [{ at: rule.at, fields: rule.fields }]
    const written = node.request[rule.shapedBy]
    return written?.form === 'literal' && isSchema(written.value)
      ? [{ at: rule.at, schema: written.value, by: rule.shapedBy }]
      : []
  })
}

const placeText = (path: ReadPath): string =>
  ['answer', ...path].reduce<string>(
    (text, step, at) => (at === 0 ? String(step) : text + (step === null ? '[…]' : `.${step}`)),
    '',
  )
const missing = (path: ReadPath, fields: readonly string[]): string => {
  const place = placeText(path.slice(0, -1))
  const has = fields.length === 0 ? 'it is no object' : `it has ${fields.join(', ')}`
  return `${place} has no field ${String(path.at(-1))}; ${has}`
}

/** The first step of the path the schema has no field for, said; null when the schema has them all or does not say. */
function missingUnder(schema: Schema, path: ReadPath, from: number): string | null {
  const step = path[from]
  if (step === undefined) return null
  const properties = schema['properties']
  if (isSchema(properties)) {
    if (step === null) return null
    const next = Object.hasOwn(properties, step) ? properties[step] : undefined
    if (next === undefined) return missing(path.slice(0, from + 1), Object.keys(properties))
    return isSchema(next) ? missingUnder(next, path, from + 1) : null
  }
  const items = schema['items']
  return step === null && isSchema(items) ? missingUnder(items, path, from + 1) : null
}

function elsewhere(name: string, known: readonly KnownPlace[]): string {
  const held = known.find(
    place =>
      'schema' in place &&
      isSchema(place.schema['properties']) &&
      Object.hasOwn(place.schema['properties'], name),
  )
  return held === undefined || !('by' in held)
    ? ''
    : `; the ${name} of ${held.by} is ${placeText([...held.at, name])}`
}

/** Why an expression reads a field its answer will not have, or null. */
export function unknownAnswerField(source: string, known: readonly KnownPlace[]): string | null {
  if (known.length === 0) return null
  for (const path of pathsRead(source, 'answer'))
    for (const place of known) {
      const { at } = place
      if (path.length <= at.length || at.some((step, index) => path[index] !== step)) continue
      if ('schema' in place) {
        const said = missingUnder(place.schema, path, at.length)
        if (said !== null) return said
        continue
      }
      const step = path[at.length]
      if (typeof step === 'string' && !place.fields.includes(step))
        return missing(path.slice(0, at.length + 1), place.fields) + elsewhere(step, known)
    }
  return null
}
