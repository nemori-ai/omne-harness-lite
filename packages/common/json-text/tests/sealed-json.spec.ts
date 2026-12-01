import { describe, expect, it } from 'vitest'
import { isSealedJson, sealJson, writeJsonText, type JsonValue } from '@omne-harness/json-text'

const nil: JsonValue = { kind: 'null' }
const str = (value: string): JsonValue => ({ kind: 'string', value })
const arr = (...items: JsonValue[]): JsonValue => ({ kind: 'array', items })
const obj = (...entries: [string, JsonValue][]): JsonValue => ({
  kind: 'object',
  entries: entries.map(([key, value]) => ({ key, value })),
})

function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
}

function tree(next: () => number, depth: number): JsonValue {
  const pick = Math.floor(next() * (depth > 4 ? 4 : 6))
  const word = (): string => ['a', 'q"b', 'é😀', '\uD800', '\\n', ''][Math.floor(next() * 6)] ?? ''
  switch (pick) {
    case 0:
      return nil
    case 1:
      return { kind: 'boolean', value: next() < 0.5 }
    case 2:
      return str(word())
    case 3:
      return { kind: 'number', lexeme: String(Math.floor(next() * 1000) - 500) }
    case 4:
      return arr(...Array.from({ length: Math.floor(next() * 4) }, () => tree(next, depth + 1)))
    default:
      return obj(
        ...Array.from(
          { length: Math.floor(next() * 4) },
          (_, at) => [`${word()}${at}`, tree(next, depth + 1)] as [string, JsonValue],
        ),
      )
  }
}

/** A tree whose nodes count each read of their fields. */
function counted(value: JsonValue, reads: { count: number }): JsonValue {
  const target: Record<string, unknown> = { ...value }
  if (value.kind === 'array') target['items'] = value.items.map(item => counted(item, reads))
  if (value.kind === 'object')
    target['entries'] = value.entries.map(entry => ({
      key: entry.key,
      value: counted(entry.value, reads),
    }))
  return new Proxy(target, {
    get(of, key, receiver) {
      reads.count += 1
      return Reflect.get(of, key, receiver)
    },
  }) as JsonValue
}

describe('a sealed value', () => {
  it('is the same tree, frozen all the way down', () => {
    const value = obj(['a', arr(str('x'), obj(['b', nil]))])
    expect(sealJson(value)).toBe(value)
    expect(isSealedJson(value)).toBe(true)
    const inner = value.kind === 'object' ? value.entries[0] : undefined
    expect(Object.isFrozen(value)).toBe(true)
    expect(Object.isFrozen(inner)).toBe(true)
    expect(Object.isFrozen(inner?.value)).toBe(true)
    expect(value.kind === 'object' && Object.isFrozen(value.entries)).toBe(true)
    const list = inner?.value
    expect(list?.kind === 'array' && Object.isFrozen(list.items)).toBe(true)
    expect(isSealedJson(obj())).toBe(false)
  })

  it('writes the same text as the same tree unsealed, alone and inside an unsealed one', () => {
    const next = random(7)
    for (let round = 0; round < 300; round += 1) {
      const value = tree(next, 0)
      const text = writeJsonText(structuredClone(value))
      const sealed = sealJson(value)
      expect(writeJsonText(sealed)).toBe(text)
      expect(writeJsonText(sealed)).toBe(text)
      expect(writeJsonText(arr(sealed, obj(['k', sealed])))).toBe(`[${text},{"k":${text}}]`)
    }
  })

  it('writes its text once, whatever tree it is written in later', () => {
    const reads = { count: 0 }
    const unit = sealJson(counted(obj(['text', str('a long reply')], ['n', arr(nil, nil)]), reads))
    const first = writeJsonText(arr(unit))
    expect(reads.count).toBeGreaterThan(0)
    reads.count = 0
    expect(writeJsonText(obj(['input', arr(unit, unit)]))).toBe(
      `{"input":[${first.slice(1, -1)},${first.slice(1, -1)}]}`,
    )
    expect(reads.count).toBe(0)
  })

  it('takes a subtree shared in two places as a tree, not a cycle', () => {
    const shared = obj(['x', arr(nil)])
    const value = arr(shared, shared, obj(['k', shared]))
    const text = writeJsonText(structuredClone(value))
    expect(writeJsonText(sealJson(value))).toBe(text)
    expect(Object.isFrozen(shared)).toBe(true)
  })

  it('reads nothing of a unit sealed before, alone or inside a tree sealed later', () => {
    const reads = { count: 0 }
    const unit = sealJson(counted(obj(['text', str('kept')], ['n', arr(nil)]), reads))
    reads.count = 0
    expect(sealJson(unit)).toBe(unit)
    const outer = sealJson(arr(unit, obj(['again', unit])))
    expect(reads.count).toBe(0)
    expect(isSealedJson(outer)).toBe(true)
  })

  it('is refused with a cycle in it, and nothing of it is sealed', () => {
    const items: JsonValue[] = []
    const looped: JsonValue = { kind: 'array', items }
    items.push(arr(looped))
    expect(() => sealJson(looped)).toThrow(/cycle/)
    expect(isSealedJson(looped)).toBe(false)
  })

  it('that is not a json-text tree is refused at each write, not remembered', () => {
    const bad = sealJson(arr({ kind: 'number', lexeme: '01' } as JsonValue))
    expect(() => writeJsonText(bad)).toThrow(TypeError)
    expect(() => writeJsonText(bad)).toThrow(TypeError)
  })
})

it('writes an unsealed tree anew, so a change in it shows', () => {
  const items: JsonValue[] = [nil]
  const value: JsonValue = { kind: 'array', items }
  expect(writeJsonText(value)).toBe('[null]')
  items.push(str('more'))
  expect(writeJsonText(value)).toBe('[null,"more"]')
})
