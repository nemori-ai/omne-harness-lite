import { FAILURES_KEPT, type Failure } from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'
import { createFailureBook } from '../src/failure-book.ts'

const at = (says: string, version = 'v1'): Failure => ({
  member: { point: 'tool.entry-sources', key: 'faulty__', id: '' },
  version,
  moment: 'call',
  when: '2026-12-15T21:00:00Z',
  says,
})

describe('the loader keeps why a tenant own code went wrong lately', () => {
  it('answers the newest first, and drops the oldest past the limit', () => {
    const book = createFailureBook()
    for (let count = 0; count < FAILURES_KEPT + 5; count += 1)
      book.told('tenant-a', 'faulty', at(`says ${String(count)}`))
    const kept = book.of('tenant-a', 'faulty')
    expect(kept).toHaveLength(FAILURES_KEPT)
    expect(kept[0]?.says).toBe(`says ${String(FAILURES_KEPT + 4)}`)
    expect(kept.at(-1)?.says).toBe('says 5')
  })

  it('tells another tenant the same as for a plugin that is not there', () => {
    const book = createFailureBook()
    book.told('tenant-a', 'faulty', at('FAULT-7f3a'))
    expect(book.of('tenant-b', 'faulty')).toEqual([])
    expect(book.of('tenant-a', 'other')).toEqual([])
  })

  it('keeps what an earlier version left, each line saying which version', () => {
    const book = createFailureBook()
    book.told('tenant-a', 'faulty', at('from v1', 'v1'))
    book.told('tenant-a', 'faulty', at('from v2', 'v2'))
    expect(book.of('tenant-a', 'faulty').map(each => each.version)).toEqual(['v2', 'v1'])
  })

  it('clears what a plugin left when it is removed, and leaves the other plugins alone', () => {
    const book = createFailureBook()
    book.told('tenant-a', 'faulty', at('gone'))
    book.told('tenant-a', 'other', at('stays'))
    book.forget('tenant-a', 'faulty')
    expect(book.of('tenant-a', 'faulty')).toEqual([])
    expect(book.of('tenant-a', 'other')).toHaveLength(1)
  })
})

describe('what a tenant no longer holds leaves nothing behind', () => {
  it('keeps only the named ones, and does not touch another tenant', () => {
    const book = createFailureBook()
    book.told('tenant-a', 'faulty', at('gone with it'))
    book.told('tenant-a', 'kept', at('stays'))
    book.told('tenant-b', 'faulty', at('another tenant'))
    book.keep('tenant-a', ['kept'])
    expect(book.of('tenant-a', 'faulty')).toEqual([])
    expect(book.of('tenant-a', 'kept')).toHaveLength(1)
    expect(book.of('tenant-b', 'faulty')).toHaveLength(1)
  })
})
