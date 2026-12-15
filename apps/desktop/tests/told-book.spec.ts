import { expect, it } from 'vitest'
import { failureBook } from '../src/page/shell/told.ts'

const spot = { point: 'notes.board', key: 'pins', id: 'm1' }

it('keeps what went wrong for each plugin, newest first and at most twenty', () => {
  const book = failureBook(() => '2026-12-15T00:00:00Z')
  for (let at = 0; at < 25; at += 1)
    book.told('tidy', spot, 'draw')(new Error(`fault ${String(at)}`))
  const kept = book.of('tidy')
  expect(kept).toHaveLength(20)
  expect(kept[0]?.says).toBe('Error: fault 24')
  expect(kept[0]?.moment).toBe('draw')
  expect(book.of('other')).toEqual([])
})

it('reads anything that was thrown into one line', () => {
  const book = failureBook(() => '2026-12-15T00:00:00Z')
  book.told('tidy', spot, 'event')('plain words')
  book.told('tidy', spot, 'event')({ code: 7 })
  const cycle: Record<string, unknown> = {}
  cycle['self'] = cycle
  book.told('tidy', spot, 'event')(cycle)
  expect(book.of('tidy').map(each => each.says)).toEqual([
    'something that cannot be written down',
    '{"code":7}',
    'plain words',
  ])
})
