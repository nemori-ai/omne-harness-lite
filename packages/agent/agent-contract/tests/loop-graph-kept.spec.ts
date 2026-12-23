import { describe, expect, it } from 'vitest'
import {
  LOOP_DEFINITION_CATALOG,
  parseLoopGraph,
  type LoopNodeCatalog,
} from '@omne-harness/agent-contract'
import { conversing, fanning } from './loop-graph-samples.ts'

/** The definition catalog, counting how often a kind is looked up in it. */
function counting(): Readonly<{ catalog: LoopNodeCatalog; looked(): number }> {
  let looked = 0
  const catalog = new Proxy(LOOP_DEFINITION_CATALOG, {
    get(target, key, receiver) {
      looked += 1
      return Reflect.get(target, key, receiver) as unknown
    },
  })
  return { catalog, looked: () => looked }
}

describe('a graph read again', () => {
  it('is checked once for the same data, and once more for other data or another catalog', () => {
    const { catalog, looked } = counting()
    const first = parseLoopGraph(conversing(), catalog)
    const once = looked()
    expect(once).toBeGreaterThan(0)
    expect(parseLoopGraph(structuredClone(conversing()), catalog)).toBe(first)
    expect(looked()).toBe(once)
    parseLoopGraph(fanning(), catalog)
    expect(looked()).toBeGreaterThan(once)
    const other = counting()
    expect(parseLoopGraph(conversing(), other.catalog)).toEqual(first)
    expect(other.looked()).toBeGreaterThan(0)
  })

  it('answers what nobody can change for the next reader, a refusal as well', () => {
    const { catalog } = counting()
    const read = parseLoopGraph(conversing(), catalog)
    if (!('ok' in read)) throw new Error('the sample is a graph')
    expect(() => Object.assign(read.ok.nodes, { more: 1 })).toThrow(TypeError)
    const wrong = parseLoopGraph({ ...conversing(), start: 'nowhere' }, catalog)
    if (!('failure' in wrong)) throw new Error('the sample is wrong')
    expect(() => (wrong.failure as unknown[]).push(1)).toThrow(TypeError)
  })

  it('keeps the last 32 read, the one read again among the latest', () => {
    const { catalog } = counting()
    const numbered = (n: number) =>
      parseLoopGraph({ ...conversing(), start: `n${String(n)}` }, catalog)
    const [first, second] = [numbered(0), numbered(1)]
    for (let n = 2; n < 32; n += 1) numbered(n)
    expect(numbered(0)).toBe(first)
    numbered(32)
    expect(numbered(0)).toBe(first)
    expect(numbered(1)).not.toBe(second)
  })

  it('leaves what it was given as it was', () => {
    const given = conversing()
    parseLoopGraph(given, counting().catalog)
    expect(Object.isFrozen(given)).toBe(false)
  })
})
