import type { Shape } from '../src/shape.ts'

/** Every kind a shape can be: the generator must reach all of them, so a kind cannot go untested unnoticed. */
export const everyKind = [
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

/** The same shapes for the same seed: a failure names a seed a person can run again. */
function numbers(seed: number): () => number {
  let state = (seed * 2_654_435_761) >>> 0
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 2_246_822_519) + 1) >>> 0
    return state / 4_294_967_296
  }
}

const LEAVES = ['text', 'number', 'integer', 'boolean', 'null', 'json'] as const

function shapeAt(next: () => number, depth: number): Shape {
  const deep = depth < 4 && next() < 0.55
  if (!deep) {
    const roll = next()
    if (roll < 0.1) return { kind: 'pattern', pattern: '^[a-z]+$', says: 'lower case letters' }
    if (roll < 0.2) return { kind: 'literal', values: ['one', 'two', 3, true] }
    if (roll < 0.28) return { kind: 'opaque', name: 'a handle', says: 'something the host made' }
    const leaf = LEAVES[Math.floor(next() * LEAVES.length)] ?? 'text'
    return { kind: leaf }
  }
  const roll = next()
  if (roll < 0.34) {
    const fields: Record<string, { shape: Shape; optional?: true }> = {}
    const many = 1 + Math.floor(next() * 3)
    for (let at = 0; at < many; at += 1) {
      const optional = next() < 0.25
      fields[`f${String(at)}`] = optional
        ? { shape: shapeAt(next, depth + 1), optional: true }
        : { shape: shapeAt(next, depth + 1) }
    }
    return { kind: 'object', fields }
  }
  if (roll < 0.52) return { kind: 'array', item: shapeAt(next, depth + 1) }
  if (roll < 0.66) return { kind: 'record', value: shapeAt(next, depth + 1) }
  if (roll < 0.82)
    return { kind: 'one-of', shapes: [shapeAt(next, depth + 1), shapeAt(next, depth + 1)] }
  return {
    kind: 'function',
    takes: [{ name: 'input', shape: shapeAt(next, depth + 1) }],
    gives: shapeAt(next, depth + 1),
  }
}

/** `many` shapes, each at most four deep, from one seed. */
export function shapesFrom(seed: number, many: number): readonly Shape[] {
  const next = numbers(seed)
  const made: Shape[] = []
  for (let at = 0; at < many; at += 1) made.push(shapeAt(next, 0))
  // Every kind must appear: the roll above reaches them all, and the test asserts it did.
  return made
}
