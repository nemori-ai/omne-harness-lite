import { describe, expect, it } from 'vitest'
import { ReadMemo } from '../src/read-memo.ts'

const WRITER = {}
const read = (output: unknown, tables: readonly string[], at: number, bytes = 10) =>
  ({ output: output as never, tables, at, bytes }) as const

describe('what a read answered is kept while nothing it read was written', () => {
  it('answers the same read again and keeps the answer from being changed', () => {
    const memo = new ReadMemo()
    memo.put(WRITER, 'k', read({ rows: [1] }, ['t'], memo.begin(WRITER)))
    const kept = memo.get(WRITER, 'k') as { rows: number[] }
    expect(kept).toEqual({ rows: [1] })
    expect(() => kept.rows.push(2)).toThrow(TypeError)
    expect(memo.get({}, 'k')).toBeUndefined()
  })

  it('forgets an answer once a table it read was written, and keeps one that read other tables', () => {
    const memo = new ReadMemo()
    memo.put(WRITER, 'a', read('a', ['t', 'u'], memo.begin(WRITER)))
    memo.put(WRITER, 'b', read('b', ['v'], memo.begin(WRITER)))
    memo.wrote(WRITER, ['u'])
    expect(memo.get(WRITER, 'a')).toBeUndefined()
    expect(memo.get(WRITER, 'b')).toBe('b')
    memo.wrote(WRITER, [])
    expect(memo.get(WRITER, 'b')).toBe('b')
  })

  it('does not keep a read that began before a write of its tables was answered', () => {
    const memo = new ReadMemo()
    const began = memo.begin(WRITER)
    memo.wrote(WRITER, ['t'])
    memo.put(WRITER, 'late', read('old', ['t'], began))
    memo.put(WRITER, 'other', read('fine', ['u'], began))
    expect(memo.get(WRITER, 'late')).toBeUndefined()
    expect(memo.get(WRITER, 'other')).toBe('fine')
  })

  it('forgets everything, also a read still on its way, when it is not known what was written', () => {
    const memo = new ReadMemo()
    memo.put(WRITER, 'a', read('a', ['t'], memo.begin(WRITER)))
    const began = memo.begin(WRITER)
    memo.doubt(WRITER)
    memo.put(WRITER, 'b', read('b', ['u'], began))
    expect([memo.get(WRITER, 'a'), memo.get(WRITER, 'b')]).toEqual([undefined, undefined])
    memo.put(WRITER, 'c', read('c', ['u'], memo.begin(WRITER)))
    expect(memo.get(WRITER, 'c')).toBe('c')
  })

  it('holds no more than its bounds: the answer used longest ago leaves first, one too large never enters', () => {
    const memo = new ReadMemo(2, 100)
    for (const key of ['a', 'b']) memo.put(WRITER, key, read(key, [], memo.begin(WRITER), 40))
    expect(memo.get(WRITER, 'a')).toBe('a')
    memo.put(WRITER, 'c', read('c', [], memo.begin(WRITER), 40))
    expect(['a', 'b', 'c'].map(key => memo.get(WRITER, key))).toEqual(['a', undefined, 'c'])
    memo.put(WRITER, 'd', read('d', [], memo.begin(WRITER), 101))
    expect(memo.get(WRITER, 'd')).toBeUndefined()
    memo.put(WRITER, 'e', read('e', [], memo.begin(WRITER), 90))
    expect(['a', 'c', 'e'].map(key => memo.get(WRITER, key))).toEqual([undefined, undefined, 'e'])
  })
})
