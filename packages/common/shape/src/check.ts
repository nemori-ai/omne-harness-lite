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
    case 'one-of': {
      // A choice of objects is written out as an author would: "an object or an object" teaches nothing.
      const ways = shape.shapes.map(each =>
        each.kind === 'object' || each.kind === 'record' ? written(each, 2) : allowsOf(each),
      )
      return ways.join(' or ')
    }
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

type LeafShape = Extract<
  Shape,
  { kind: 'text' | 'number' | 'integer' | 'boolean' | 'null' | 'json' }
>

function leafMisfit(shape: LeafShape, value: unknown, at: Path): Misfit | null {
  switch (shape.kind) {
    case 'text':
      return typeof value === 'string' ? null : refusal(at, value, shape)
    case 'number':
      return Number.isFinite(value) ? null : refusal(at, value, shape)
    case 'integer':
      return Number.isInteger(value) ? null : refusal(at, value, shape)
    case 'boolean':
      return typeof value === 'boolean' ? null : refusal(at, value, shape)
    case 'null':
      return value === null ? null : refusal(at, value, shape)
    case 'json':
      return value === undefined || typeof value === 'function' ? refusal(at, value, shape) : null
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
      const max = shape.max ?? Number.POSITIVE_INFINITY
      if (value.length > max)
        return {
          at,
          given: `a list of ${String(value.length)}`,
          allows: `at most ${String(max)}`,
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
  if (!(KINDS as readonly unknown[]).includes(kind)) return `${where} has no kind it can be`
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
  if (kind === 'array' || kind === 'record')
    return shapeProblem(value[kind === 'array' ? 'item' : 'value'], [...at, kind])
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
    return shapeProblem(value['gives'], [...at, 'gives'])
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

const isIndex = (step: string | number): boolean => /^\d+$/u.test(String(step))

function stepAt(here: Shape, step: string | number): Shape | null {
  const unwrapped = here.kind === 'array' && !isIndex(step) ? stepAt(here.item, step) : undefined
  if (unwrapped !== undefined) return unwrapped
  if (here.kind === 'object' && typeof step === 'string') return here.fields[step]?.shape ?? null
  if (here.kind === 'array' || here.kind === 'record')
    return here.kind === 'array' ? here.item : here.value
  if (here.kind === 'function')
    return step === 'gives'
      ? here.gives
      : (here.takes.find(param => param.name === step)?.shape ?? null)
  if (here.kind === 'one-of')
    return here.shapes.map(each => stepAt(each, step)).find(each => each !== null) ?? null
  return null
}

function placeAt(shape: Shape, at: Path): Shape | null {
  let here: Shape | null = shape
  for (const step of at) {
    if (here === null) return null
    here = stepAt(here, step)
  }
  return here
}

const NESTED = ['object', 'record', 'array', 'one-of', 'function']

/** The places an author can ask for on their own: the fields of this level that hold more. */
function deeper(shape: Shape, at: Path): readonly string[] {
  if (shape.kind === 'object')
    return Object.entries(shape.fields)
      .filter(([, field]) => NESTED.includes(field.shape.kind))
      .map(([name]) => [...at, name].join('/'))
  if (shape.kind === 'array') return deeper(shape.item, at)
  if (shape.kind === 'function')
    return [
      ...shape.takes
        .filter(param => NESTED.includes(param.shape.kind))
        .map(param => [...at, param.name].join('/')),
      ...(NESTED.includes(shape.gives.kind) ? [[...at, 'gives'].join('/')] : []),
    ]
  if (shape.kind === 'one-of') return [...new Set(shape.shapes.flatMap(each => deeper(each, at)))]
  return []
}

const comment = (said: string | undefined): string => (said === undefined ? '' : `  // ${said}`)

function hasTellingField(shape: Shape, depth: number): boolean {
  if (depth <= 0) return false
  if (shape.kind === 'array' && shape.item.kind === 'object')
    return hasTellingField(shape.item, depth)
  return (
    shape.kind === 'object' &&
    Object.values(shape.fields).some(field => (field.says ?? field.shape.says) !== undefined)
  )
}

function expandedLines(
  shape: Shape,
  depth: number,
  pad: string,
  before: string,
  after: string,
): string[] | null {
  if (depth <= 0) return null
  const inner = `${pad}  `
  if (shape.kind === 'object') {
    const fields = Object.entries(shape.fields).flatMap(([name, field]) =>
      block(
        field.shape,
        depth - 1,
        inner,
        `${name}${field.optional === true ? '?' : ''}: `,
        '',
        field.says ?? field.shape.says,
      ),
    )
    return [`${pad}${before}{`, ...fields, `${pad}}${after}`]
  }
  if (shape.kind === 'array' && shape.item.kind === 'object') {
    const many = shape.nonempty === true ? ', at least one' : ''
    const most = shape.max === undefined ? '' : `, at most ${String(shape.max)}`
    return block(shape.item, depth, pad, before, `[]${many}${most}${after}`, undefined)
  }
  if (shape.kind === 'one-of') {
    const ways = shape.shapes.flatMap(each => block(each, depth - 1, inner, '| ', '', each.says))
    return [`${pad}${before}one of:`, ...ways]
  }
  if (shape.kind === 'function') {
    const takes = shape.takes.flatMap(param =>
      block(param.shape, depth - 1, inner, `${param.name}: `, '', param.shape.says),
    )
    const gives = block(shape.gives, depth - 1, pad, ') => ', after, shape.gives.says)
    return [`${pad}${before}(`, ...takes, ...gives]
  }
  return null
}

/** One place as an author writes it: on one line while it fits, a field to a line when it does not. */
/** A place's words, wrapped rather than cut: what it says is kept whole, each line within the width. */
function noteLines(pad: string, said: string): string[] {
  const head = `${pad}// `
  const room = Math.max(1, LINE - head.length)
  const out: string[] = []
  let rest = said
  while (rest.length > room) {
    const at = rest.lastIndexOf(' ', room)
    const stop = at > 0 ? at : room
    out.push(`${head}${rest.slice(0, stop)}`)
    rest = rest.slice(stop).trimStart()
  }
  out.push(`${head}${rest}`)
  return out
}

function block(
  shape: Shape,
  depth: number,
  pad: string,
  before: string,
  after: string,
  said: string | undefined,
): string[] {
  const one = `${pad}${before}${written(shape, depth)}${after}`
  const telling = hasTellingField(shape, depth)
  if (!telling && `${one}${comment(said)}`.length <= LINE) return [`${one}${comment(said)}`]
  const note = said === undefined ? [] : noteLines(pad, said)
  if (!telling && one.length <= LINE) return [...note, one]
  const opened = expandedLines(shape, depth, pad, before, after)
  return opened === null ? [...note, cut(one)] : [...note, ...opened]
}

function lines(shape: Shape, depth: number, at: Path): string[] {
  const out = block(shape, depth, '', at.length === 0 ? '' : `${at.join('/')}: `, '', shape.says)
  const places = deeper(shape, at)
  if (out.some(line => line.includes('…')) && places.length > 0)
    out.push(`  ask for ${places.slice(0, 8).join(', ')} to see inside`)
  return out.map(line => cut(line))
}

const bytesOf = (line: string): number => new TextEncoder().encode(line).length

function within(made: readonly string[]): readonly string[] {
  const kept: string[] = []
  let size = 0
  for (const [index, line] of made.entries()) {
    const next = size + bytesOf(line) + 1
    if (next > FIRST_ANSWER_BYTES - 64)
      return [...kept, `… ${String(made.length - index)} more lines: ask for a place on its own`]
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
