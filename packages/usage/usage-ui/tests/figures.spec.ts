import { describe, expect, it } from 'vitest'
import { amountOf, costAgainst, linesOf, minus, shareOf, trendOf } from '../src/model/figures.ts'
import { beforeOf, sinceFirst, windowOf } from '../src/model/range.ts'
import type { Measures, QueryResult } from '../src/model/shapes.ts'
import { measures, result } from './fixtures/fake-usage.ts'

const costing = (known: string, unit = 'USD', unknown = 0): Measures => ({
  ...measures(1),
  cost: { sums: [{ unit, known }], unknown },
})
const cell = (name: string | null, known: string) => ({
  key: ['model', name],
  measures: costing(known),
})
const tool = { key: ['tool', null], measures: { ...measures(1), calls: 7 } }

function answer(names: readonly (readonly [string | null, string])[]): QueryResult {
  const groups = [...names.map(([name, known]) => cell(name, known)), tool]
  const base = result(['source'])
  return {
    ...base,
    total: costing('10'),
    groups,
    buckets: base.buckets.map(bucket => ({ ...bucket, groups })),
  }
}
const labels = {
  of: () => '某天',
  name: (name: string | null) => name ?? '没记下',
  split: 'model',
} as const

describe('钱花在哪', () => {
  it('只算模型请求，贵的在前，没记下名字的最后；工具执行不落进「没记下」', () => {
    const lines = linesOf(
      answer([
        [null, '9'],
        ['b', '1'],
        ['a', '3'],
      ]),
      'model',
    )
    expect(lines.map(line => line.name)).toEqual(['a', 'b', null])
    expect(linesOf(answer([]), 'tool').map(line => line.measures.calls)).toEqual([7])
  })

  it('占比按费用；有两种货币时按 token；一笔都不知道时是未知', () => {
    const one = answer([['a', '2.5']])
    expect(shareOf(linesOf(one, 'model')[0]!, one)).toBe(0.25)
    const two = {
      ...one,
      total: {
        ...costing('1'),
        cost: {
          sums: [
            { unit: 'USD', known: '1' },
            { unit: 'CNY', known: '2' },
          ],
          unknown: 0,
        },
      },
    }
    expect(shareOf(linesOf(two, 'model')[0]!, two)).toBe(1)
    const none = { ...one, total: { ...one.total, cost: { sums: [], unknown: 3 } } }
    expect(amountOf([{ key: ['model', 'a'], measures: none.total }], 'cost', null)).toBeNull()
  })
})

describe('走势', () => {
  it('前五样各有颜色，其余合成一段，各段加起来还是全部', () => {
    const names = Array.from({ length: 8 }, (_, i) => [`m${i}`, String(8 - i)] as const)
    const trend = trendOf(answer(names), 'cost', labels)
    expect(trend.series.map(item => item.label)).toEqual([
      'm0',
      'm1',
      'm2',
      'm3',
      'm4',
      '其余 3 个',
    ])
    const sum = Object.values(trend.rows[0]!.values).reduce<number>((a, b) => a + (b ?? 0), 0)
    expect(sum).toBe(36)
  })

  it('旁边标出上一段的同一刻，那一刻没有记录时是未知，不是零', () => {
    const now = answer([['a', '1']])
    const before = { ...answer([['z', '4']]), buckets: now.buckets.slice(0, 1) }
    expect(trendOf(now, 'cost', labels, before).rows.map(row => row.mark)).toEqual([1, null])
    expect(trendOf(now, 'cost', labels).rows[0]).not.toHaveProperty('mark')
  })

  it('数工具执行时只数工具执行', () => {
    const trend = trendOf(answer([['a', '1']]), 'tools', labels)
    expect(trend.series.map(item => item.label)).toEqual(['工具执行'])
    expect(trend.rows[0]!.values).toEqual({ tool: 7 })
  })
})

describe('和上一段比', () => {
  it('钱按位相减，不经浮点', () => {
    expect(minus('0.3', '0.1')).toBe('0.2')
    expect(minus('1', '1.000001')).toBe('-0.000001')
    expect(minus('12', '2.5')).toBe('9.5')
    expect(minus('7.10', '7.1')).toBe('0')
    expect(minus('一', '1')).toBeNull()
  })

  it('多、少、一样、之前没有记录，各说各的；货币不同时不比', () => {
    expect(costAgainst(costing('4.82'), costing('3.91'))).toEqual({
      kind: 'more',
      by: '0.91',
      unit: 'USD',
    })
    expect(costAgainst(costing('1'), costing('3'))).toMatchObject({ kind: 'less', by: '2' })
    expect(costAgainst(costing('1'), costing('1.0'))).toEqual({ kind: 'same' })
    expect(costAgainst(costing('1'), { ...costing('0'), units: 0 })).toEqual({
      kind: 'nothing-before',
    })
    expect(costAgainst(costing('1'), costing('1', 'CNY'))).toBeNull()
  })
})

describe('比的两段一样长', () => {
  const now = new Date(2026, 11, 22, 15, 40)
  it.each(['today', 'week', 'month'] as const)('%s：上一段起于前一段，止于同一个钟点', choice => {
    const [own, before] = [windowOf(choice, now), beforeOf(choice, now)]
    const days = { today: 1, week: 7, month: 30 }[choice]
    const back = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate() - days)
    expect(before.since).toEqual(back(own.since))
    expect(before.bucket).toBe(own.bucket)
    expect(before.before).toEqual(new Date(2026, 11, 22 - days, 16))
  })

  it('会话两天以内按钟点看，更长的按天看', () => {
    expect(sinceFirst(new Date(2026, 11, 22, 10, 5), now)).toEqual({
      since: new Date(2026, 11, 22, 10),
      before: new Date(2026, 11, 22, 16),
      bucket: 'hour',
    })
    expect(sinceFirst(new Date(2026, 11, 12, 10, 5), now)).toEqual({
      since: new Date(2026, 11, 12),
      before: new Date(2026, 11, 23),
      bucket: 'day',
    })
  })
})
