import { expect, it } from 'vitest'
import {
  FAILURES_KEPT,
  FAILURE_SAYS_LIMIT,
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
