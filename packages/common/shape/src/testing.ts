import type { Path, Shape } from './shape.ts'

export type Spoiling = Readonly<{ at: Path; value: unknown; says: string }>

function numbers(seed: number): () => number {
  let state = (seed * 2_654_435_761 + 1) >>> 0
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 2_246_822_519) + 1) >>> 0
    return state / 4_294_967_296
  }
}

function made(shape: Shape, next: () => number): unknown {
  switch (shape.kind) {
    case 'text':
      return `text ${String(Math.floor(next() * 1000))}`
    case 'number':
      return Math.round(next() * 1000) / 10
    case 'integer':
      return Math.floor(next() * 1000)
    case 'boolean':
      return next() < 0.5
    case 'null':
      return null
    case 'json':
      return next() < 0.5 ? { any: 'thing' } : [1, 'two']
    case 'pattern':
      return 'abc'
    case 'literal':
      return shape.values[Math.floor(next() * shape.values.length)] ?? shape.values[0]
    case 'object': {
      const value: Record<string, unknown> = {}
      for (const [name, field] of Object.entries(shape.fields))
        if (field.optional !== true || next() < 0.7) value[name] = made(field.shape, next)
      return value
    }
    case 'record':
      return { one: made(shape.value, next), two: made(shape.value, next) }
    case 'array': {
      const many = shape.nonempty === true ? 1 + Math.floor(next() * 2) : Math.floor(next() * 3)
      return Array.from({ length: many }, () => made(shape.item, next))
    }
    case 'one-of': {
      const picked = shape.shapes[Math.floor(next() * shape.shapes.length)] ?? shape.shapes[0]
      return picked === undefined ? null : made(picked, next)
    }
    case 'function':
      return () => undefined
    case 'opaque':
      return { opaque: shape.name }
  }
}

export function sample(shape: Shape, seed: number): unknown {
  return made(shape, numbers(seed))
}

function wrongFor(shape: Shape): unknown {
  const wrong: Record<string, unknown> = {
    text: 7,
    number: 'seven',
    integer: 1.5,
    boolean: 'yes',
    null: 'null',
    json: undefined,
    pattern: 'NOT LOWER',
    literal: 'none of them',
    object: 'not an object',
    record: 'not an object',
    array: 'not a list',
    'one-of': undefined,
    function: 'not a function',
    opaque: undefined,
  }
  return wrong[shape.kind]
}

// A spoiling is always a whole value, never a fragment.
function replacedAt(whole: unknown, at: Path, put: unknown): unknown {
  if (at.length === 0) return put
  const [step, ...rest] = at
  if (typeof step === 'number' && Array.isArray(whole)) {
    const copy = [...whole]
    copy[step] = replacedAt(whole[step], rest, put)
    return copy
  }
  if (typeof step === 'string' && isRecord(whole))
    return { ...whole, [step]: replacedAt(whole[step], rest, put) }
  return whole
}

function withoutAt(whole: unknown, at: Path, name: string): unknown {
  const holder = at.length === 0 ? whole : readAt(whole, at)
  if (!isRecord(holder)) return whole
  const without: Record<string, unknown> = { ...holder }
  delete without[name]
  return replacedAt(whole, at, without)
}

function readAt(whole: unknown, at: Path): unknown {
  let here: unknown = whole
  for (const step of at) {
    if (typeof step === 'number' && Array.isArray(here)) here = here[step]
    else if (typeof step === 'string' && isRecord(here)) here = here[step]
    else return undefined
  }
  return here
}

function spoilingsAt(shape: Shape, whole: unknown, at: Path, found: Spoiling[]): void {
  // An opaque place takes anything, and so does json: there is no value that spoils them.
  const spoiled = wrongFor(shape)
  if (spoiled !== undefined)
    found.push({
      at,
      value: replacedAt(whole, at, spoiled),
      says: `${shape.kind} given something else`,
    })
  const here = readAt(whole, at)
  if (shape.kind === 'object' && isRecord(here)) {
    for (const [name, field] of Object.entries(shape.fields)) {
      const inside = [...at, name]
      if (!(name in here)) continue
      spoilingsAt(field.shape, whole, inside, found)
      if (field.optional !== true)
        found.push({ at: inside, value: withoutAt(whole, at, name), says: 'a field left out' })
    }
    found.push({
      at: [...at, 'stray'],
      value: replacedAt(whole, at, { ...here, stray: 1 }),
      says: 'a field nobody declared',
    })
  }
  if (shape.kind === 'array' && Array.isArray(here))
    for (const index of here.keys()) spoilingsAt(shape.item, whole, [...at, index], found)
  if (shape.kind === 'record' && isRecord(here))
    for (const name of Object.keys(here)) spoilingsAt(shape.value, whole, [...at, name], found)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Every way this value can be spoiled against this shape, each with the place it spoils. */
export function spoilings(shape: Shape, value: unknown): readonly Spoiling[] {
  const found: Spoiling[] = []
  spoilingsAt(shape, value, [], found)
  return found
}
