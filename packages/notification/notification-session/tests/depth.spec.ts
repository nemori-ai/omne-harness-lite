import { describe, expect, it } from 'vitest'
import type { InputId } from '@omne-harness/session-contract'
import {
  DEPTH_KINDS,
  unitInputOf,
  unitOfRecord,
  unitRecord,
  UNIT_ORIGIN_OWNER,
  wakeDepthIn,
  type HistoryEntry,
} from '../src/index.ts'
import { LEGAL_TENANT, SESSION } from './world.ts'

const inputOf = (unit: string) => `in-${unit}` as InputId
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
const depth = (...oldestFirst: HistoryEntry[]) => wakeDepthIn(oldestFirst.toReversed(), inputOf)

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

  it('counts no input of another owner, whatever its record says, and reads the two kinds that tell a depth', () => {
    expect(depth(started('in-person'), other)).toEqual({ depth: 0, complete: false })
    expect(depth(started('x'), started('in-person'), other)).toEqual({ depth: 0, complete: true })
    expect(DEPTH_KINDS).toEqual(['run.started', 'message.system_reminder'])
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
