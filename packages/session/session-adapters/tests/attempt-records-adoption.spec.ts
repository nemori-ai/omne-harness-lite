import type { SessionAttemptRecord } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import { emptySessionSources, withAttemptRecords } from '../src/testing/session-sources.ts'

const evidence = (record: string) => ({
  owner: 'test',
  record,
  revision: '1',
  digest: `d-${record}`,
})

const recordOf = (n: number): SessionAttemptRecord =>
  Object.freeze({
    run: `run-${String(n)}`,
    attempt: `attempt-${String(n)}`,
    execution: `execution-${String(n)}`,
    ordinal: '1',
    started: evidence(`started-${String(n)}`),
    grant: evidence(`grant-${String(n)}`),
  }) as never

const records = (count: number) => Array.from({ length: count }, (_, at) => recordOf(at + 1))

describe('adopting the attempt records of a snapshot', () => {
  it('keeps the sources as they are when every record is already held as that very record', () => {
    const held = records(3)
    const sources = withAttemptRecords(emptySessionSources(), held)
    expect(withAttemptRecords(sources, held)).toBe(sources)
    expect(withAttemptRecords(sources, [...held])).toBe(sources)
    expect(withAttemptRecords({ ...sources, attempts: new Map(sources.attempts) }, held)).toEqual(
      sources,
    )
  })

  it('indexes them again when one more arrives, one is gone, or one is another record', () => {
    const held = records(3)
    const sources = withAttemptRecords(emptySessionSources(), held)
    const more = withAttemptRecords(sources, [...held, recordOf(4)])
    expect(more).not.toBe(sources)
    expect([...more.attempts.keys()]).toEqual(['attempt-1', 'attempt-2', 'attempt-3', 'attempt-4'])
    const fewer = withAttemptRecords(sources, held.slice(0, 2))
    expect([...fewer.attempts.keys()]).toEqual(['attempt-1', 'attempt-2'])
    expect([...fewer.grantByAttempt.keys()]).toEqual(['attempt-1', 'attempt-2'])
    const other = { ...held[1]!, ordinal: '2' }
    const changed = withAttemptRecords(sources, [held[0]!, other, held[2]!])
    expect(changed).not.toBe(sources)
    expect(changed.attempts.get('attempt-2')).toBe(other)
    expect(changed.attemptsByExecution.get('execution-2')).toEqual([other])
  })
})
