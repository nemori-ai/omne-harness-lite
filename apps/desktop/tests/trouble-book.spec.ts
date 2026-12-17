import { expect, it } from 'vitest'
import { troubleBook } from '../src/page/shell/troubles.ts'

const spot = { point: 'notes.board', key: 'pins', id: 'm1' }

it('keeps what went wrong as troubles of the place, newest first and at most twenty', () => {
  const book = troubleBook()
  for (let at = 0; at < 25; at += 1) book.told(spot, 'draw')(new Error(`fault ${String(at)}`))
  const kept = book.troubles()
  expect(kept).toHaveLength(20)
  expect(kept[0]).toEqual({
    ...spot,
    at: [],
    given: 'Error: fault 24',
    allows: 'a drawing that draws without throwing',
    moment: 'draw',
  })
})

it('names the place it happened in, and says nothing of who put it', () => {
  const book = troubleBook()
  book.told({ point: 'shell.pages', key: '', id: 'weather' }, 'event')(new Error('the button'))
  const [only] = book.troubles()
  expect(only?.point).toBe('shell.pages')
  expect(only?.id).toBe('weather')
  expect(only?.moment).toBe('event')
  expect(JSON.stringify(only), 'the shell does not know whose item it is').not.toContain('plugin')
})

it('reads anything that was thrown into one line', () => {
  const book = troubleBook()
  book.told(spot, 'event')('plain words')
  book.told(spot, 'event')('  spaced\t\nwords  ')
  book.told(spot, 'event')(new Error(''))
  book.told(spot, 'event')('a'.repeat(240))
  book.told(spot, 'event')('b'.repeat(241))
  book.told(spot, 'event')({ code: 7 })
  const cycle: Record<string, unknown> = {}
  cycle['self'] = cycle
  book.told(spot, 'event')(cycle)
  expect(book.troubles().map(each => each.given)).toEqual([
    'something that cannot be written down',
    '{"code":7}',
    `${'b'.repeat(239)}…`,
    'a'.repeat(240),
    'Error',
    'spaced words',
    'plain words',
  ])
  expect(book.troubles()[0]?.allows).toBe('a handler that answers without throwing')
})

it('deduplicates only when point, key, id, moment and given all match, moving the duplicate to the front', () => {
  const book = troubleBook()
  book.told(spot, 'draw')('same')
  book.told({ ...spot, point: 'notes.other' }, 'draw')('same')
  book.told({ ...spot, key: 'other' }, 'draw')('same')
  book.told({ ...spot, id: 'm2' }, 'draw')('same')
  book.told(spot, 'event')('same')
  book.told(spot, 'draw')('other')
  expect(book.troubles()).toHaveLength(6)
  book.told(spot, 'draw')('same')
  expect(book.troubles()).toHaveLength(6)
  expect(book.troubles()[0]).toMatchObject({ ...spot, moment: 'draw', given: 'same' })
})
