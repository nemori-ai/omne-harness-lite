import { expect, it } from 'vitest'
import {
  FAILURES_KEPT,
  FAILURE_SAYS_LIMIT,
  failureOf,
  failureSays,
  recentFailures,
  type Failure,
} from '../src/failure.ts'

const one = (says: string): Failure => ({
  member: { point: 'notes.board', key: 'pins', id: '' },
  version: 'sha256:a',
  moment: 'call',
  when: '2026-12-15T00:00:00Z',
  says,
})

it('the newest is first and at most twenty are kept', () => {
  let kept: readonly Failure[] = []
  for (let at = 0; at < 25; at += 1) kept = recentFailures(kept, one(`fault ${String(at)}`))
  expect(kept).toHaveLength(FAILURES_KEPT)
  expect(kept[0]?.says).toBe('fault 24')
  expect(kept.at(-1)?.says).toBe('fault 5')
})

it('reading without adding keeps what is there, still at most twenty', () => {
  const kept = recentFailures([one('a'), one('b')])
  expect(kept.map(each => each.says)).toEqual(['a', 'b'])
})

it('what it says is one line and no longer than the limit', () => {
  expect(failureSays('  two   lines\nhere  ')).toBe('two lines here')
  const long = 'x'.repeat(FAILURE_SAYS_LIMIT + 50)
  const said = failureSays(long)
  expect(said).toHaveLength(FAILURE_SAYS_LIMIT)
  expect(said.endsWith('…')).toBe(true)
})

it('anything a guest throws becomes one readable line', () => {
  const member = { point: 'notes.board', key: 'pins', id: '' }
  const made = (thrown: unknown) =>
    failureOf(member, 'sha256:a', 'call', '2026-12-15T00:00:00Z', thrown).says
  expect(made(new Error('the feed is down'))).toBe('Error: the feed is down')
  expect(made(new TypeError(''))).toBe('TypeError')
  expect(made('plain words')).toBe('plain words')
  expect(made({ code: 7 })).toBe('{"code":7}')
  const cycle: Record<string, unknown> = {}
  cycle['self'] = cycle
  expect(made(cycle)).toBe('something that cannot be written down')
  expect(made(new Error('x'.repeat(400)))).toHaveLength(FAILURE_SAYS_LIMIT)
})
