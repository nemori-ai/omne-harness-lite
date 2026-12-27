import { describe, expect, it } from 'vitest'
import { isGoesOnInput } from '@omne-harness/session-contract'
import {
  DEPTH_KINDS,
  NOTIFICATION_INPUT_SOURCE,
  turnDepth,
  unitOfRecord,
  unitRecord,
  UNIT_ORIGIN_OWNER,
  type HistoryEntry,
} from '../src/index.ts'

const [G1, G2] = ['in_goes-on_1', 'in_goes-on_2']

const started = (...initial: string[]): HistoryEntry => ({
  kind: 'run.started',
  payload: { initial },
})
const routed = (input: string, origin: object, source: object = {}): HistoryEntry => ({
  kind: 'intake.routed',
  payload: { input, origin, source },
})
const woke = (unit: string, depth: number, owner = UNIT_ORIGIN_OWNER): HistoryEntry =>
  routed(unit, { owner, record: unitRecord({ unit, depth }) }, { name: NOTIFICATION_INPUT_SOURCE })
const said = (input: string): HistoryEntry => routed(input, { owner: 'person', record: input })
/** The session after a turn that handed off, and the input that goes on with its work. */
const opened = (input: string | null): HistoryEntry => ({
  kind: 'session.opened',
  payload: { goesOn: input === null ? null : { input } },
})
const goesOn = (input: string): readonly HistoryEntry[] => [
  opened(input),
  routed(input, { owner: 'session', record: input }),
]

/** Entries are given oldest first here and read newest first, one a page. Null: the history cannot be read on. */
async function reading(...oldestFirst: readonly (HistoryEntry | null)[]) {
  let read = 0
  async function* pages() {
    for (const entry of oldestFirst.toReversed()) {
      read += 1
      yield entry === null ? undefined : [entry]
    }
  }
  return { depth: await turnDepth(pages()), read }
}
const depth = async (...oldestFirst: readonly (HistoryEntry | null)[]) =>
  (await reading(...oldestFirst)).depth

describe('how deep the turn in progress stands', () => {
  it('tells the input that goes on by what Session names it', () => {
    expect([G1, G2, 'p'].map(isGoesOnInput)).toEqual([true, true, false])
  })

  it('is 0 for a turn that began with no notification, and for no turn at all', async () => {
    expect(await depth(woke('u1', 2), started('u1'), said('p'), started('p'))).toBe(0)
    expect(await depth()).toBe(0)
  })

  it('is the depth of the unit the turn began with', async () => {
    expect(await depth(woke('u1', 2), started('u1'))).toBe(2)
  })

  it('is the deepest of the units it began with and the ones that came since', async () => {
    const entries = [woke('u1', 1), woke('u2', 3), started('u1', 'u2'), woke('u3', 2)]
    expect(await depth(...entries)).toBe(3)
    expect(await depth(...entries, woke('u4', 5))).toBe(5)
  })

  it('does not count a unit of an earlier turn, or one that waits for a later turn', async () => {
    expect(await depth(woke('u0', 4), started('u0'), woke('u1', 1), started('u1'))).toBe(1)
    expect(await depth(woke('u1', 4), said('p'), started('p'))).toBe(0)
  })

  it('counts a unit a failed turn gave back, however many turns lie between', async () => {
    expect(await depth(woke('u1', 2), started('u1'), started('u1'))).toBe(2)
  })

  it('reads back only to the inputs the turn began with', async () => {
    const before = [woke('u0', 4), started('u0')]
    expect(await reading(...before, woke('u1', 1), said('p'), started('u1', 'p'))).toEqual({
      depth: 1,
      read: 3,
    })
  })

  it('counts no input of another owner, whatever its record says, and reads the kinds that tell a depth', async () => {
    expect(await depth(woke('u9', 9, 'runtime-context'), started('u9'))).toBe(0)
    expect(DEPTH_KINDS).toEqual(['run.started', 'intake.routed', 'session.opened'])
  })

  it('cannot be told while an input it began with cannot be read', async () => {
    expect(await depth(null, started('u1'))).toBeUndefined()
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
})

describe('how deep a turn stands when it goes on with the work of one that handed off', () => {
  const first = [woke('u1', 3), started('u1')]

  it('is as deep as the deepest of the turns the work went through', async () => {
    const second = [...first, ...goesOn(G1), started(G1)]
    expect(await depth(...second)).toBe(3)
    expect(await depth(...second, ...goesOn(G2), started(G2))).toBe(3)
    expect(await depth(...second, woke('u2', 4), ...goesOn(G2), started(G2))).toBe(4)
    expect(await depth(...first, ...goesOn(G1), woke('u2', 5), started(G1, 'u2'))).toBe(5)
  })

  it('counts nothing of the turns before the work began', async () => {
    const earlier = [woke('u0', 7), started('u0')]
    expect(await reading(...earlier, ...first, ...goesOn(G1), started(G1))).toEqual({
      depth: 3,
      read: 5,
    })
  })

  it('goes on with the work after a turn that failed or handed off before it took anything', async () => {
    const second = [...first, ...goesOn(G1), started(G1)]
    expect(await depth(...second, started(G1))).toBe(3)
    expect(await depth(...second, opened(G1), started(G1))).toBe(3)
  })

  it('is its own once the work ended, or was not gone on with', async () => {
    const second = [...first, ...goesOn(G1), started(G1)]
    expect(await depth(...second, said('p'), started('p'))).toBe(0)
    expect(await depth(...first, ...goesOn(G1), said('p'), started('p'))).toBe(0)
    expect(await depth(...first, opened(null), said('p'), started('p'))).toBe(0)
    expect(await depth(...first, said('q'), ...goesOn(G1), started('q'))).toBe(0)
  })

  it('cannot be told while the turn that handed off cannot be read', async () => {
    expect(await depth(null, ...goesOn(G1), started(G1))).toBeUndefined()
  })
})
