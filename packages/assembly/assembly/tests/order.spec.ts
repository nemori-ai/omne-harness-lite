import { describe, expect, it } from 'vitest'
import {
  edgesOf,
  needsOf,
  startsAfter,
  stopsAfter,
  withAsked,
  type RowEdges,
} from '../src/index.ts'

const row = (name: string, provides: string[], injects: string[]) => ({ name, provides, injects })

describe('停与起的次序只由依赖图定', () => {
  it('清单里的提供与注入变成行到行的边；注入没有人提供的键不成边', () => {
    const edges = edgesOf([
      row('storage', ['storage'], []),
      row('identity', ['identity'], ['storage', 'clock']),
      row('session', [], ['identity', 'storage', 'session']),
    ])
    expect([...edges]).toEqual([
      ['storage', []],
      ['identity', ['storage']],
      ['session', ['identity', 'storage']],
    ])
  })

  it('一行注入自己提供的键不成边；两个键来自同一行只成一条边；互相需要的两行各自只需要对方', () => {
    const edges = edgesOf([
      row('self', ['own'], ['own']),
      row('storage', ['storage', 'blobs'], []),
      row('session', [], ['storage', 'blobs']),
    ])
    expect([...edges]).toEqual([
      ['self', []],
      ['storage', []],
      ['session', ['storage']],
    ])
    const mutual: RowEdges = new Map([
      ['a', ['b']],
      ['b', ['a']],
    ])
    expect([...needsOf(mutual)].map(([name, needs]) => [name, [...needs]])).toEqual([
      ['a', ['b']],
      ['b', ['a']],
    ])
  })

  it('一条链：提供方在注入方结束之后才停，在注入方之前起', () => {
    const edges: RowEdges = new Map([
      ['a', ['b']],
      ['b', ['c']],
      ['c', []],
    ])
    expect([...stopsAfter(edges)]).toEqual([
      ['a', []],
      ['b', ['a']],
      ['c', ['a', 'b']],
    ])
    expect([...startsAfter(edges)]).toEqual([
      ['a', ['b', 'c']],
      ['b', ['c']],
      ['c', []],
    ])
  })

  it('没有依赖关系的不分先后；互相依赖的也不分先后', () => {
    const edges: RowEdges = new Map([
      ['x', ['y']],
      ['y', ['x']],
      ['z', []],
      ['w', ['x']],
    ])
    expect(stopsAfter(edges).get('x')).toEqual(['w'])
    expect(stopsAfter(edges).get('y')).toEqual(['w'])
    expect(stopsAfter(edges).get('z')).toEqual([])
    expect(startsAfter(edges).get('w')).toEqual(['x', 'y'])
  })

  it('随机的无环图：每条依赖都排进了两种次序，并且两种次序互为反向', () => {
    let seed = 9
    const next = (): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
      return seed / 4294967296
    }
    const shapes = new Set<string>()
    for (let run = 0; run < 400; run += 1) {
      const names = Array.from({ length: 4 + Math.floor(next() * 6) }, (_, index) => `r${index}`)
      // An edge only goes from a later row to an earlier one: no cycle.
      const edges: RowEdges = new Map(
        names.map((name, index) => [name, names.slice(0, index).filter(() => next() < 0.35)]),
      )
      const needs = needsOf(edges)
      const stops = stopsAfter(edges)
      const starts = startsAfter(edges)
      for (const [name, needed] of needs)
        for (const other of needed) {
          expect(stops.get(other)).toContain(name)
          expect(starts.get(name)).toContain(other)
        }
      for (const [name, first] of stops)
        for (const other of first) expect(starts.get(other)).toContain(name)
      shapes.add(JSON.stringify([...edges]))
    }
    console.log(`order property: ${String(shapes.size)} distinct graphs of 400`)
    expect(shapes.size).toBeGreaterThan(300)
  })
})

describe('一行停的时候还要问的那些行', () => {
  const edges: RowEdges = new Map([
    ['session', []],
    ['host', ['session']],
    ['check', ['session', 'points']],
    ['points', []],
    ['caller', ['host']],
  ])

  it('给的一方排到问的一方之后停；没问到的照旧', () => {
    const order = stopsAfter(withAsked(edges, new Map([['host', ['check', 'points']]])).edges)
    expect(order.get('check')).toEqual(['host', 'caller'])
    expect(order.get('points')).toEqual(['host', 'check', 'caller'])
    expect(order.get('session')).toEqual(['host', 'check', 'caller'])
    expect(order.get('host')).toEqual(['caller'])
  })

  it('会成环的不加，并说出是哪一条：给的一方自己需要问的一方，或两行互相问，都不打乱原来的次序', () => {
    const before = stopsAfter(edges)
    const own = withAsked(edges, new Map([['host', ['caller', 'host', 'nobody']]]))
    expect(stopsAfter(own.edges)).toEqual(before)
    expect(own.leftOut).toEqual([['host', 'caller']])
    const both = withAsked(
      edges,
      new Map([
        ['host', ['check']],
        ['check', ['host']],
      ]),
    )
    expect(both.leftOut).toEqual([['check', 'host']])
    expect(stopsAfter(both.edges).get('check')).toEqual(['host', 'caller'])
    expect(stopsAfter(both.edges).get('host')).toEqual(['caller'])
  })

  it('不改给它的那张图', () => {
    const copy = structuredClone(edges)
    withAsked(edges, new Map([['host', ['check']]]))
    expect(edges).toEqual(copy)
  })
})
