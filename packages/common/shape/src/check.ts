import type { Field, FunctionShape, Misfit, Path, Shape } from './shape.ts'

const KINDS = [
  'text',
  'number',
  'integer',
  'boolean',
  'null',
  'json',
  'pattern',
  'literal',
  'object',
  'record',
  'array',
  'one-of',
  'function',
  'opaque',
] as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function given(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'a list'
  if (typeof value === 'function') return 'a function'
  if (isRecord(value)) return 'an object'
  if (typeof value === 'string') return `the text ${JSON.stringify(value)}`
  if (typeof value === 'number') return `the number ${String(value)}`
  if (typeof value === 'boolean') return String(value)
  return 'nothing'
}

export function allowsOf(shape: Shape): string {
  switch (shape.kind) {
    case 'text':
      return 'text'
    case 'number':
      return 'a number'
    case 'integer':
      return 'a whole number'
    case 'boolean':
      return 'true or false'
    case 'null':
      return 'null'
    case 'json':
      return 'any JSON value'
    case 'pattern':
      return `text matching ${shape.pattern}`
    case 'literal':
      return `one of ${shape.values.map(value => JSON.stringify(value)).join(', ')}`
    case 'object':
      return 'an object'
    case 'record':
      return 'an object of any names'
    case 'array':
      return shape.nonempty === true ? 'a list with something in it' : 'a list'
    case 'one-of':
      return shape.shapes.map(each => allowsOf(each)).join(' or ')
    case 'function':
      return 'a function'
    case 'opaque':
      return shape.name
  }
}

const refusal = (at: Path, value: unknown, shape: Shape): Misfit => ({
  at,
  given: given(value),
  allows: allowsOf(shape),
})

function leafMisfit(shape: Shape, value: unknown, at: Path): Misfit | null {
  switch (shape.kind) {
    case 'text':
      return typeof value === 'string' ? null : refusal(at, value, shape)
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : refusal(at, value, shape)
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value) ? null : refusal(at, value, shape)
    case 'boolean':
      return typeof value === 'boolean' ? null : refusal(at, value, shape)
    case 'null':
      return value === null ? null : refusal(at, value, shape)
    case 'json':
      return value === undefined || typeof value === 'function' ? refusal(at, value, shape) : null
    default:
      return refusal(at, value, shape)
  }
}

function objectMisfit(
  fields: Readonly<Record<string, Field>>,
  shape: Shape,
  value: unknown,
  at: Path,
): Misfit | null {
  if (!isRecord(value)) return refusal(at, value, shape)
  for (const [name, field] of Object.entries(fields)) {
    const here = [...at, name]
    if (!(name in value) || value[name] === undefined) {
      if (field.optional === true) continue
      return { at: here, given: 'nothing', allows: allowsOf(field.shape) }
    }
    const inside = misfitAt(field.shape, value[name], here)
    if (inside !== null) return inside
  }
  const stray = Object.keys(value).find(name => !(name in fields))
  if (stray !== undefined)
    return { at: [...at, stray], given: given(value[stray]), allows: 'no field of this name' }
  return null
}

function misfitAt(shape: Shape, value: unknown, at: Path): Misfit | null {
  switch (shape.kind) {
    case 'object':
      return objectMisfit(shape.fields, shape, value, at)
    case 'record': {
      if (!isRecord(value)) return refusal(at, value, shape)
      for (const [name, each] of Object.entries(value)) {
        if (shape.key !== undefined) {
          const key = misfitAt(shape.key, name, [...at, name])
          if (key !== null) return key
        }
        const inside = misfitAt(shape.value, each, [...at, name])
        if (inside !== null) return inside
      }
      return null
    }
    case 'array': {
      if (!Array.isArray(value)) return refusal(at, value, shape)
      if (shape.nonempty === true && value.length === 0) return refusal(at, value, shape)
      if (shape.max !== undefined && value.length > shape.max)
        return {
          at,
          given: `a list of ${String(value.length)}`,
          allows: `at most ${String(shape.max)}`,
        }
      for (const [index, item] of value.entries()) {
        const inside = misfitAt(shape.item, item, [...at, index])
        if (inside !== null) return inside
      }
      return null
    }
    case 'one-of': {
      for (const each of shape.shapes) if (misfitAt(each, value, at) === null) return null
      return refusal(at, value, shape)
    }
    case 'pattern':
      return typeof value === 'string' && new RegExp(shape.pattern, 'u').test(value)
        ? null
        : refusal(at, value, shape)
    case 'literal':
      return shape.values.some(allowed => allowed === value) ? null : refusal(at, value, shape)
    case 'function':
      return typeof value === 'function' ? null : refusal(at, value, shape)
    case 'opaque':
      return value === undefined ? refusal(at, value, shape) : null
    default:
      return leafMisfit(shape, value, at)
  }
}

export function shapeProblem(value: unknown, at: Path = []): string | null {
  const where = at.length === 0 ? 'the shape' : `the shape at ${at.join('/')}`
  if (!isRecord(value)) return `${where} is not an object`
  const kind = value['kind']
  if (typeof kind !== 'string' || !KINDS.includes(kind as (typeof KINDS)[number]))
    return `${where} has no kind it can be`
  if (kind === 'pattern') {
    if (typeof value['pattern'] !== 'string') return `${where} has no pattern`
    try {
      new RegExp(value['pattern'], 'u')
    } catch {
      return `${where} has a pattern that is no pattern`
    }
  }
  if (kind === 'literal') {
    const values = value['values']
    if (!Array.isArray(values) || values.length === 0) return `${where} lists no values`
  }
  if (kind === 'object') {
    const fields = value['fields']
    if (!isRecord(fields)) return `${where} has no fields`
    for (const [name, field] of Object.entries(fields)) {
      if (!isRecord(field)) return `${where}/${name} is not a field`
      const inside = shapeProblem(field['shape'], [...at, name])
      if (inside !== null) return inside
    }
  }
  if (kind === 'array' || kind === 'record') {
    const inside = shapeProblem(value[kind === 'array' ? 'item' : 'value'], [...at, kind])
    if (inside !== null) return inside
  }
  if (kind === 'one-of') {
    const shapes = value['shapes']
    if (!Array.isArray(shapes) || shapes.length === 0) return `${where} is a choice of nothing`
    for (const [index, each] of shapes.entries()) {
      const inside = shapeProblem(each, [...at, index])
      if (inside !== null) return inside
    }
  }
  if (kind === 'function') {
    const takes = value['takes']
    if (!Array.isArray(takes)) return `${where} says nothing about what it takes`
    for (const [index, param] of takes.entries()) {
      if (!isRecord(param) || typeof param['name'] !== 'string')
        return `${where}/takes/${String(index)} has no name`
      const inside = shapeProblem(param['shape'], [...at, 'takes', index])
      if (inside !== null) return inside
    }
    const gives = shapeProblem(value['gives'], [...at, 'gives'])
    if (gives !== null) return gives
  }
  if (kind === 'opaque' && typeof value['name'] !== 'string') return `${where} has no name`
  return null
}

/** Where a value does not fit a shape; null when it fits. A function is only checked to be one; an opaque is not checked. */
export function misfit(shape: Shape, value: unknown): Misfit | null {
  return misfitAt(shape, value, [])
}

export function returnMisfit(shape: FunctionShape, returned: unknown): Misfit | null {
  return misfitAt(shape.gives, returned, ['what it answered'])
}

export function describedPaths(shape: Shape, at: Path = []): readonly Path[] {
  if (shape.kind === 'object')
    return Object.entries(shape.fields).flatMap(([name, field]) => [
      [...at, name],
      ...describedPaths(field.shape, [...at, name]),
    ])
  if (shape.kind === 'array') return describedPaths(shape.item, [...at, 0])
  if (shape.kind === 'record') return describedPaths(shape.value, [...at, '*'])
  if (shape.kind === 'one-of') return shape.shapes.flatMap(each => describedPaths(each, at))
  return []
}

const LINE = 120
const FIRST_ANSWER_BYTES = 4096

function cut(line: string): string {
  return line.length <= LINE ? line : `${line.slice(0, LINE - 1)}…`
}

const says = (shape: Shape): string => (shape.says === undefined ? '' : `  // ${shape.says}`)

function written(shape: Shape, depth: number): string {
  switch (shape.kind) {
    case 'object': {
      const names = Object.entries(shape.fields)
      if (depth <= 0) return names.length === 0 ? '{}' : '{ … }'
      const parts = names.map(
        ([name, field]) =>
          `${name}${field.optional === true ? '?' : ''}: ${written(field.shape, depth - 1)}`,
      )
      return `{ ${parts.join(', ')} }`
    }
    case 'record':
      return depth <= 0 ? '{ [name]: … }' : `{ [name]: ${written(shape.value, depth - 1)} }`
    case 'array': {
      if (depth <= 0) return '…[]'
      const item = written(shape.item, depth - 1)
      const many = shape.nonempty === true ? ', at least one' : ''
      const most = shape.max === undefined ? '' : `, at most ${String(shape.max)}`
      const inside = item.includes('|') || item.includes('=>') ? `(${item})` : item
      return `${inside}[]${many}${most}`
    }
    case 'one-of':
      return depth <= 0 ? '… | …' : shape.shapes.map(each => written(each, depth - 1)).join(' | ')
    case 'function':
      return `(${shape.takes.map(param => `${param.name}: ${written(param.shape, depth - 1)}`).join(', ')}) => ${written(shape.gives, depth - 1)}`
    case 'literal':
      return shape.values.map(value => JSON.stringify(value)).join(' | ')
    case 'pattern':
      return `text matching ${shape.pattern}`
    case 'opaque':
      return shape.name
    case 'integer':
      return 'whole number'
    case 'json':
      return 'any JSON'
    default:
      return shape.kind
  }
}

function placeAt(shape: Shape, at: Path): Shape | null {
  let here: Shape | null = shape
  for (const step of at) {
    if (here === null) return null
    if (here.kind === 'object' && typeof step === 'string') here = here.fields[step]?.shape ?? null
    else if (here.kind === 'array') here = here.item
    else if (here.kind === 'record') here = here.value
    else if (here.kind === 'function' && step === 'gives') here = here.gives
    else if (here.kind === 'one-of')
      here = here.shapes.map(each => placeAt(each, [step])).find(each => each !== null) ?? null
    else return null
  }
  return here
}

/** The places an author can ask for on their own: the fields of this level. */
function deeper(shape: Shape, at: Path): readonly string[] {
  if (shape.kind === 'object')
    return Object.entries(shape.fields)
      .filter(([, field]) => ['object', 'record', 'array', 'one-of'].includes(field.shape.kind))
      .map(([name]) => [...at, name].join('/'))
  if (shape.kind === 'one-of') return shape.shapes.flatMap(each => deeper(each, at))
  return []
}

function lines(shape: Shape, depth: number, at: Path): string[] {
  const head = written(shape, depth)
  const out = at.length === 0 ? [head] : [`${at.join('/')}: ${head}`]
  if (shape.kind === 'object')
    for (const [name, field] of Object.entries(shape.fields))
      if (field.shape.says !== undefined) out.push(`  ${name}${says(field.shape)}`)
  const places = deeper(shape, at)
  if (head.includes('…') && places.length > 0)
    out.push(`  ask for ${places.slice(0, 8).join(', ')} to see inside`)
  return out.map(line => cut(line))
}

const bytesOf = (line: string): number => new TextEncoder().encode(line).length

function within(made: readonly string[]): readonly string[] {
  const kept: string[] = []
  let size = 0
  for (const [index, line] of made.entries()) {
    const next = size + bytesOf(line) + 1
    if (next > FIRST_ANSWER_BYTES - 64) {
      kept.push(`… ${String(made.length - index)} more lines: ask for a place on its own`)
      break
    }
    kept.push(line)
    size = next
  }
  return kept
}

export function describe(shape: Shape, options: { depth: number; at?: Path }): readonly string[] {
  const at = options.at ?? []
  const place = placeAt(shape, at)
  if (place === null) return [cut(`${at.join('/')}: no place of this name`)]
  return within(lines(place, options.depth, at))
}

export function misfitText(given: Misfit): string {
  const where = given.at.length === 0 ? 'the value' : given.at.map(step => String(step)).join('/')
  return `${where}: ${given.given}; this place takes ${given.allows}`
}

const WITHHELD = 'withheld: this call carries a credential'

export function withheldMisfit(given: Misfit): Misfit {
  return { ...given, given: WITHHELD }
}
