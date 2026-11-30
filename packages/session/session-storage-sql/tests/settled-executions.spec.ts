import type { JsonValue } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { encodeValue } from '../src/codec.ts'
import {
  settledDigest,
  settledText,
  snapshotAsked,
  type SettledExecutions,
} from '../src/worker/settled-executions.ts'

const listOf = (names: readonly string[]) =>
  names.map(name => ({
    run: `run-${name}`,
    execution: { execution: `execution-${name}`, readThrough: '7' },
  })) as unknown as SettledExecutions

const digestOf = (list: SettledExecutions): string => settledDigest(list.map(settledText))

const SNAPSHOT = encodeValue({ run: { kind: 'idle' } })

const scope = (session: string) => ({ tenant: 'tenant-a', session })

const whole = (session: string, list: SettledExecutions) =>
  snapshotAsked(scope(session), {
    snapshot: SNAPSHOT,
    executions: { digest: digestOf(list), list: encodeValue(list) },
  })

const named = (session: string, list: SettledExecutions) =>
  snapshotAsked(scope(session), { snapshot: SNAPSHOT, executions: { digest: digestOf(list) } })

describe('the settled executions the worker holds for a session', () => {
  it('are answered by their digest once they were listed, and not before', () => {
    const list = listOf(['one', 'two'])
    expect(named('fresh', list)).toBeNull()
    expect(whole('fresh', list)).toMatchObject({ run: { kind: 'idle' }, executions: list })
    expect(named('fresh', list)).toMatchObject({ executions: list })
    expect(named('fresh', listOf(['one', 'two', 'three']))).toBeNull()
  })

  it('refuse a list that is not the one its digest is of', () => {
    const list = listOf(['one'])
    const input = (executions: JsonValue) => ({ snapshot: SNAPSHOT, executions })
    const refused = (executions: JsonValue) => () =>
      snapshotAsked(scope('refused'), input(executions))
    expect(refused({ digest: digestOf(list), list: encodeValue(listOf(['other'])) })).toThrow(
      'invalid input',
    )
    expect(refused({ digest: digestOf(list), list: encodeValue('one') })).toThrow('invalid input')
    expect(refused({ digest: 7, list: encodeValue(list) })).toThrow('invalid input')
    expect(refused('one')).toThrow('invalid input')
    expect(refused(null)).toThrow('invalid input')
    expect(() =>
      snapshotAsked(scope('refused'), { executions: { digest: digestOf(list) } }),
    ).toThrow('invalid input')
    expect(named('refused', list)).toBeNull()
  })

  it('are held for the 256 sessions asked last: one more forgets the one asked longest ago', () => {
    const list = listOf(['kept'])
    const session = (at: number) => `bounded-${String(at)}`
    for (let at = 1; at <= 256; at += 1) whole(session(at), list)
    expect(named(session(1), list)).not.toBeNull()
    whole(session(1), list)
    whole(session(257), list)
    expect(named(session(2), list)).toBeNull()
    expect(named(session(1), list)).not.toBeNull()
    expect(named(session(3), list)).not.toBeNull()
    expect(named(session(257), list)).not.toBeNull()
  })
})
