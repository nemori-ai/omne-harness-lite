import { expect, it } from 'vitest'
import type { SessionId } from '@omne-harness/session-contract'
import { createCounts } from '../src/counts.ts'
import { sessionKey } from '../src/scheduling.ts'
import { TENANT_A, TENANT_B } from './fixtures/harness.ts'

const at = (session: string, tenant = TENANT_A) => ({ tenant, session: session as SessionId })

it('counts each session by itself, from the start again once it was dropped', () => {
  const counts = createCounts()
  const first = counts.more(at('one'))
  expect([counts.more(at('one')).times, counts.more(at('two')).times]).toEqual([2, 1])
  expect(counts.stands(at('one'), first)).toBe(true)
  counts.drop(at('one'))
  expect(counts.stands(at('one'), first)).toBe(false)
  expect([counts.more(at('one')).times, counts.more(at('two')).times]).toEqual([1, 2])
  expect(counts.stands(at('one'), first)).toBe(false)
})

it('drops a session that two scans in a row did not list, and touches no other tenant', () => {
  const counts = createCounts()
  const refs = [at('one'), at('two'), at('two', TENANT_B)]
  const more = () => refs.map(ref => counts.more(ref).times)
  const scan = (...sessions: string[]) =>
    counts.listed(TENANT_A, new Set(sessions.map(session => sessionKey(at(session)))))
  more()
  scan('one')
  expect(more()).toEqual([2, 2, 2])
  scan('one', 'two')
  scan('one')
  expect(more()).toEqual([3, 3, 3])
  scan('one')
  expect(more()).toEqual([4, 1, 4])
})

it('drops a whole tenant, and no other', () => {
  const counts = createCounts()
  for (const ref of [at('one'), at('two', TENANT_B)]) counts.more(ref)
  counts.dropAll(TENANT_A)
  expect([at('one'), at('two', TENANT_B)].map(ref => counts.more(ref).times)).toEqual([1, 2])
})
