import { describe, expect, it } from 'vitest'
import {
  decodePosition,
  encodePosition,
  entriesBackTo,
  entriesSince,
  OPENED,
  pagesBack,
  pagesOf,
  type At,
  type HistoryPage,
} from '../src/index.ts'

const SESSION = 'session-1'
const AT = { tenant: {}, session: SESSION } as unknown as At
const entry = (id: string, kind = 'message.user', payload: object = { kind: 'null' }) => ({
  id,
  kind,
  payload,
})
type Asked = Readonly<{ how: string; input: Record<string, unknown> }>

/** A history of these pages, and what was asked of it. */
function history(pages: readonly object[]) {
  const asked: Asked[] = []
  const answer = (how: string) => async (input: Record<string, unknown>) => {
    asked.push({ how, input })
    const at = how === 'next' ? Number(input['cursor']) : 0
    const page = pages[at]
    if (page === undefined) return { failure: { kind: 'unavailable' } }
    const next = at + 1 < pages.length ? String(at + 1) : null
    return { ok: { entries: [], next, exhausted: next === null, ...page } }
  }
  const face = { begin: answer('begin'), since: answer('since'), next: answer('next') }
  const historyOf = async () => ({ history: face, access: AT }) as never
  return { asked, historyOf }
}

describe('a page of a history', () => {
  it('begins at the beginning, or after an entry, and goes on where the last one ended', async () => {
    const { asked, historyOf } = history([{}, {}])
    const page = pagesOf(historyOf, ['message.user'])
    await page({ ...AT, after: null, cursor: null })
    await page({ ...AT, after: '7', cursor: null })
    await page({ ...AT, after: '7', cursor: '1' })
    expect(asked.map(({ how, input }) => [how, input['after'], input['direction']])).toEqual([
      ['begin', undefined, 'forward'],
      ['since', '7', undefined],
      ['next', undefined, undefined],
    ])
    expect(asked[0]?.input['kinds']).toEqual(['message.user'])
  })

  it('gives its entries as plain data, and no next once it is the last', async () => {
    const payload = {
      kind: 'object',
      entries: [{ key: 'n', value: { kind: 'number', lexeme: '2' } }],
    }
    const { historyOf } = history([{ entries: [entry('1', 'message.tool', payload)], segment: 3 }])
    expect(await pagesOf(historyOf, [])({ ...AT, after: null, cursor: null })).toEqual({
      kind: 'read',
      value: {
        entries: [{ id: '1', kind: 'message.tool', payload: { n: 2 } }],
        next: null,
        segment: 3,
      },
    })
  })

  it('is unavailable when the history is, or cannot be reached', async () => {
    const away = { kind: 'unavailable' }
    const ask = { ...AT, after: null, cursor: null }
    expect(await pagesOf(history([]).historyOf, [])(ask)).toEqual(away)
    expect(await pagesOf(async () => undefined, [])(ask)).toEqual(away)
  })
})

describe('a page from the newest back', () => {
  it('begins at the end and goes on where the last one ended, each page oldest first', async () => {
    const newest = { entries: [entry('4'), entry('3')], segment: 2 }
    const { asked, historyOf } = history([newest, { entries: [entry('2')] }])
    const page = pagesBack(historyOf, ['message.user'])
    const first = await page({ ...AT, cursor: null })
    expect(first).toMatchObject({
      value: { entries: [{ id: '3' }, { id: '4' }], next: '1', segment: 2 },
    })
    expect(await page({ ...AT, cursor: '1' })).toMatchObject({
      value: { entries: [{ id: '2' }], next: null, segment: 1 },
    })
    expect(asked.map(({ how, input }) => [how, input['direction'], input['from']])).toEqual([
      ['begin', 'backward', null],
      ['next', undefined, undefined],
    ])
  })

  it('is unavailable when the history is, or cannot be reached', async () => {
    const ask = { ...AT, cursor: null }
    expect(await pagesBack(history([]).historyOf, [])(ask)).toEqual({ kind: 'unavailable' })
    expect(await pagesBack(async () => undefined, [])(ask)).toEqual({ kind: 'unavailable' })
  })
})

describe('the entries back to a place', () => {
  const pages = (all: readonly HistoryPage[]) => async (input: { cursor: string | null }) => {
    const value = all[Number(input.cursor ?? 0)]
    return value === undefined
      ? ({ kind: 'unavailable' } as const)
      : { kind: 'read' as const, value }
  }
  const at = (place: string | null) => ({
    tenant: AT.tenant,
    session: SESSION,
    since: encodePosition({ session: SESSION as never, entry: place }),
  })
  const ids = (read: Awaited<ReturnType<typeof entriesBackTo>>) =>
    read?.entries.map(({ entry: each, segment }) => [(each as { id: string }).id, segment])
  const OPENS = entry('4', OPENED, { ordinal: 2 })
  const THREE = [
    { entries: [entry('6')], next: '1', segment: 2 },
    { entries: [entry('3'), OPENS, entry('5')], next: '2', segment: 1 },
    { entries: [entry('1'), entry('2')], next: null, segment: 1 },
  ]
  const never = () => false

  it('are those after it in their order, each with the segment it was written in', async () => {
    const read = await entriesBackTo(pages(THREE), at('3'), 4, never)
    expect(ids(read)).toEqual([
      ['4', 2],
      ['5', 2],
      ['6', 2],
    ])
    expect(read?.whole).toBe(true)
    const all = await entriesBackTo(pages(THREE), at(null), 4, never)
    expect(ids(all)?.map(([id]) => id)).toEqual(['1', '2', '3', '4', '5', '6'])
    expect(all?.whole).toBe(true)
  })

  it('stop where enough was seen, and are not whole when the limit comes first', async () => {
    const enough = await entriesBackTo(pages(THREE), at('1'), 4, () => true)
    expect([ids(enough), enough?.whole]).toEqual([[['6', 2]], true])
    const short = await entriesBackTo(pages(THREE), at('1'), 2, never)
    expect([ids(short)?.length, short?.whole]).toEqual([4, false])
  })

  it('cannot be told when a page is away, or the place is not in this session', async () => {
    expect(await entriesBackTo(pages([]), at('1'), 4, never)).toBeNull()
    expect(await entriesBackTo(pages(THREE), at('9'), 4, never)).toBeNull()
    const elsewhere = { ...at('1'), session: 'other' }
    expect(await entriesBackTo(pages(THREE), elsewhere, 4, never)).toBeNull()
  })
})

describe('the entries after a place', () => {
  const pages = (all: readonly HistoryPage[]) => async (input: { cursor: string | null }) => {
    const value = all[Number(input.cursor ?? 0)]
    return value === undefined
      ? ({ kind: 'unavailable' } as const)
      : { kind: 'read' as const, value }
  }
  const since = encodePosition({ session: SESSION as never, entry: '4' })
  const from = { tenant: AT.tenant, session: SESSION, since }

  it('are read to the end, each with the segment it was written in', async () => {
    const read = await entriesSince(
      pages([
        { entries: ['a', { kind: OPENED, payload: { ordinal: 2 } }, 'b'], next: '1', segment: 1 },
        { entries: ['c'], next: null, segment: 2 },
      ]),
      from,
      4,
    )
    expect(read?.map(({ segment }) => segment)).toEqual([1, 2, 2, 2])
  })

  it('are none that can be told when a page is away, the limit is reached, or the place is of another session', async () => {
    const endless = pages([{ entries: ['a'], next: '0', segment: 1 }])
    expect(await entriesSince(endless, from, 3)).toBeNull()
    expect(await entriesSince(pages([]), from, 3)).toBeNull()
    expect(await entriesSince(endless, { ...from, session: 'other' }, 3)).toBeNull()
  })

  it('stop where enough was seen', async () => {
    const endless = pages([{ entries: ['a'], next: '0', segment: 1 }])
    expect(await entriesSince(endless, from, 3, () => true)).toHaveLength(1)
  })
})

it('a place is read back as it was put together, and nothing else is one', () => {
  const place = { session: SESSION as never, entry: '12' }
  expect(decodePosition(encodePosition(place))).toEqual(place)
  expect(decodePosition(encodePosition({ ...place, entry: null }))?.entry).toBeNull()
  expect(['', '#1', 'session-1#', 'session-1'].map(decodePosition)).toEqual([
    null,
    null,
    null,
    null,
  ])
})
