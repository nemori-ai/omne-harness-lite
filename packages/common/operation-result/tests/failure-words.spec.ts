import { expect, it } from 'vitest'
import { failureWords } from '@omne-harness/operation-result'

const SAFE = (text: string) =>
  text.length > 0 &&
  text.length <= 200 &&
  [...text].every(char => char >= ' ' && char !== '\u007f') &&
  !text.includes('://')

it('says the kind and every detail a failure carries, not the kind alone', () => {
  expect(
    failureWords({ kind: 'invalid', field: 'request/parameters', reason: 'media-not-read' }),
  ).toBe('invalid: field=request/parameters reason=media-not-read')
  expect(failureWords({ kind: 'unavailable', owner: 'session', diagnostic: 'read_timeout' })).toBe(
    'unavailable: owner=session diagnostic=read_timeout',
  )
  expect(failureWords({ kind: 'denied' })).toBe('denied')
})

it('leaves out what is not a plain value: a nested record says nothing of its insides', () => {
  expect(
    failureWords({ kind: 'unsupported', field: 'request.kind', adapter: { name: 'x' }, n: 3 }),
  ).toBe('unsupported: field=request.kind n=3')
})

// A seeded generator, so a red run names the case that broke.
function random(seed: number) {
  let state = seed >>> 0
  return (below: number) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state % below
  }
}
const PIECES = [
  'a',
  'Z',
  ' ',
  '\n',
  '\t',
  '://',
  'https://x.y/z',
  '\u0000',
  '\u007f',
  'é',
  '中',
  '-',
]

it('is always one safe line that begins with the kind, whatever the details hold', () => {
  for (let seed = 1; seed <= 500; seed++) {
    const next = random(seed)
    const text = (length: number) =>
      Array.from({ length }, () => PIECES[next(PIECES.length)] ?? '').join('')
    const failure: Record<string, unknown> & { kind: string } = { kind: `k${String(next(9))}` }
    for (let index = 0; index < next(5); index++) failure[`f${String(index)}`] = text(next(80))
    const words = failureWords(failure)
    expect(SAFE(words), `seed ${String(seed)}: ${JSON.stringify(words)}`).toBe(true)
    expect(words.startsWith(failure.kind), `seed ${String(seed)}`).toBe(true)
  }
})
