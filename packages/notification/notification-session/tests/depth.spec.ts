import { describe, expect, it } from 'vitest'
import type { InputId } from '@omne-harness/session-contract'
import {
  DEPTH_KINDS,
  turnDepthAlong,
  unitOfRecord,
  unitRecord,
  UNIT_ORIGIN_OWNER,
  type HistoryEntry,
} from '../src/index.ts'
import { unitInputOf, wakeDepthIn } from '../src/depth.ts'
import { LEGAL_TENANT, SESSION } from './world.ts'

const inputsOf = (unit: string) => [`in-${unit}` as InputId]
const started = (...initial: string[]): HistoryEntry => ({
  kind: 'run.started',
  payload: { initial },
})
const woke = (unit: string, depth: number): HistoryEntry => ({
  kind: 'message.system_reminder',
  payload: { source: { owner: UNIT_ORIGIN_OWNER, record: unitRecord({ unit, depth }) } },
})
const other: HistoryEntry = {
  kind: 'message.system_reminder',
  payload: { source: { owner: 'runtime-context', record: unitRecord({ unit: 'u9', depth: 9 }) } },
}
/** Entries are given oldest first here and read newest first. */
const depth = (...oldestFirst: HistoryEntry[]) => {
  const { depth: deepest, complete } = wakeDepthIn(oldestFirst.toReversed(), inputsOf)
  return { depth: deepest, complete }
}

describe('how deep the turn in progress stands', () => {
  it('is 0 for a turn that began with no notification', () => {
    expect(depth(started('x'), other, started('in-person'))).toEqual({ depth: 0, complete: true })
  })

  it('is the depth of the unit the turn began with', () => {
    expect(depth(started('x'), woke('u1', 2), started('in-u1'))).toEqual({
      depth: 2,
      complete: true,
    })
  })

  it('is the deepest of the units it began with and the ones that came since', () => {
    const entries = [
      started('x'),
      woke('u1', 1),
      woke('u2', 3),
      started('in-u1', 'in-u2'),
      woke('u3', 2),
    ]
    expect(depth(...entries)).toEqual({ depth: 3, complete: true })
    expect(depth(...entries, woke('u4', 5))).toEqual({ depth: 5, complete: true })
  })

  it('does not count a unit that an earlier turn began with', () => {
    expect(depth(woke('u0', 4), started('in-u0'), woke('u1', 1), started('in-u1'))).toEqual({
      depth: 1,
      complete: true,
    })
    expect(depth(started('in-u0'), woke('u1', 4), started('in-person'))).toEqual({
      depth: 0,
      complete: true,
    })
  })

  it('counts a unit that came while the turn before was ending', () => {
    expect(depth(started('x'), woke('u1', 2), other, started('in-u1', 'in-person'))).toEqual({
      depth: 2,
      complete: true,
    })
  })

  it('says the entries do not reach back while an input the turn began with is not among them', () => {
    expect(depth(started('in-u1'))).toEqual({ depth: 0, complete: false })
    expect(depth(other)).toEqual({ depth: 0, complete: false })
    expect(depth(woke('u1', 2), started('in-u1'))).toEqual({ depth: 2, complete: true })
  })

  it('counts no input of another owner, whatever its record says, and reads the kinds that tell a depth', () => {
    expect(depth(started('in-person'), other)).toEqual({ depth: 0, complete: false })
    expect(depth(started('x'), started('in-person'), other)).toEqual({ depth: 0, complete: true })
    expect(DEPTH_KINDS).toEqual(['run.started', 'message.system_reminder', 'session.handed-off'])
  })

  it('takes no record that is not a unit of this member', () => {
    for (const record of [
      '',
      'x',
      '{}',
      '["notification-unit",2,1,"u"]',
      '["notification-unit",1,0,"u"]',
      '["notification-unit",1,1.5,"u"]',
      '["notification-unit",1,1,""]',
      '["other",1,1,"u"]',
      '["notification-unit",1,1,7]',
      '["notification-unit",1,"1","u"]',
      '["notification-unit",1,1,"u",0]',
      '["notification-unit",1,1]',
      '7',
      'null',
    ])
      expect(unitOfRecord(record)).toBeNull()
    expect(unitOfRecord(7)).toBeNull()
    expect(unitOfRecord(unitRecord({ unit: 'u', depth: 1 }))).toEqual({ unit: 'u', depth: 1 })
  })

  it('names the input of a unit as Session does', () => {
    const of = unitInputOf(LEGAL_TENANT, SESSION as Parameters<typeof unitInputOf>[1])
    expect(of('u1')).toBe(of('u1'))
    expect(of('u1')).not.toBe(of('u2'))
    expect(of('u1')).toMatch(/^[0-9a-f]{64}$/u)
  })
})

describe('how deep a turn stands when its work was handed on', () => {
  type Session = Parameters<typeof unitInputOf>[1]
  const id = (session: string, unit: string) => unitInputOf(LEGAL_TENANT, session as Session)(unit)
  const handedOff: HistoryEntry = { kind: 'session.handed-off', payload: {} }
  /** The histories oldest first, read one entry a page; a session without one cannot be read. */
  async function along(histories: Readonly<Record<string, readonly HistoryEntry[] | null>>) {
    const read: string[] = []
    const answer = await turnDepthAlong(
      LEGAL_TENANT,
      Object.keys(histories) as Session[],
      async function* (session) {
        read.push(session)
        const history = histories[session] ?? null
        if (history === null) yield undefined
        for (const entry of history?.toReversed() ?? []) yield [entry]
      },
    )
    return { depth: answer, read }
  }

  it('is as deep as the turn that handed off, through every session it went on in at once', async () => {
    const a = [started('x'), woke('u1', 3), started(id('a', 'u1')), handedOff]
    const b = [started('baton'), handedOff]
    expect(await along({ a, b, c: [started('baton')] })).toEqual({
      depth: 3,
      read: ['c', 'b', 'a'],
    })
    expect(await along({ a, b: [started('baton'), woke('u2', 4)] })).toMatchObject({ depth: 4 })
  })

  it('does not count a turn a person began in the origin after it handed off', async () => {
    const a = [started('x'), started('in-person'), handedOff, woke('u1', 5), started(id('a', 'u1'))]
    expect(await along({ a, b: [started('baton')] })).toMatchObject({ depth: 0 })
  })

  it('is its own from the second turn on, and the origin is not read', async () => {
    const a = [started('x'), woke('u1', 3), started(id('a', 'u1')), handedOff]
    const b = [started('baton'), started('in-person')]
    expect(await along({ a, b })).toEqual({ depth: 0, read: ['b'] })
  })

  it('counts a unit the origin had taken and its handoff forwarded', async () => {
    const b = [started('baton'), woke('u1', 2), started(id('a', 'u1'))]
    expect(await along({ a: [started('x'), handedOff], b })).toEqual({ depth: 2, read: ['b'] })
  })

  it('cannot be told while a session it went on from cannot be read', async () => {
    expect(await along({ a: null, b: [started('baton')] })).toMatchObject({ depth: undefined })
  })
})
