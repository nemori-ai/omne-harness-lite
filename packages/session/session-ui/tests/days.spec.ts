import { describe, expect, it } from 'vitest'
import type { HistoryEntry } from '../src/model/content.ts'
import type { Item } from '../src/model/conversation.ts'
import { dayStarts } from '../src/model/days.ts'

const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString()
const TODAY = new Date(2026, 11, 22, 18)

const read = (...times: readonly (string | undefined)[]) => {
  const entries = times.map((time, index): HistoryEntry => ({
    entryId: String(index + 1),
    revision: String(index + 1),
    kind: 'message.user',
    payload: {},
    ...(time === undefined ? {} : { at: time }),
  }))
  const items = entries.map((entry): Item => ({
    kind: 'message',
    key: entry.entryId,
    role: 'user',
    parts: [],
    live: false,
  }))
  return [...dayStarts(items, entries, TODAY)]
}

describe('一天从哪一行开始', () => {
  it('换了一天才有一行；都是今天说的就没有', () => {
    expect(read(at(22, 9), at(22, 17))).toEqual([])
    expect(read(at(20, 9), at(20, 23), at(22, 0))).toEqual([
      ['1', at(20, 9)],
      ['3', at(22, 0)],
    ])
  })

  it('没记下时刻的算在前一天里，全没记下就一行也没有', () => {
    expect(read(undefined, undefined)).toEqual([])
    expect(read(at(21, 9), undefined, at(21, 10), undefined, at(22, 8))).toEqual([
      ['1', at(21, 9)],
      ['5', at(22, 8)],
    ])
  })
})
