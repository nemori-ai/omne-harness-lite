// What the daemon keeps of each session unit whose holder fell (C23 of #2381): how often in a row its work in
// hand was cut off, and whether it is normal, paused and waiting for its outcome, or isolated.
import { describe, expect, it } from 'vitest'
import { UnitInterruptions, type FallBasis } from '../src/unit-interruptions.ts'

const UNIT = 't/ses_a'
const OTHER = 't/ses_b'

function kept(limit = 3) {
  const records: Record<string, unknown>[] = []
  const lines: string[] = []
  const units = new UnitInterruptions({
    limit,
    write: record => records.push(record),
    stderr: line => lines.push(line),
  })
  return { units, records, lines }
}

const fall = (over: Partial<FallBasis> = {}): FallBasis => ({
  slot: 1,
  pid: 100,
  code: 1,
  signal: null,
  traced: null,
  judged: false,
  ...over,
})

/** The holder takes the unit up again, says it is at work on it, and then that it is not. */
function workedThrough(units: UnitInterruptions, unit = UNIT): void {
  units.handed(unit)
  units.heard([unit])
  units.heard([])
}

describe('the count of a unit whose work in hand was cut off', () => {
  it('counts a unit the fallen holder said it was at work on, and not one it did not', () => {
    const { units } = kept()
    units.heard([UNIT])
    units.fell([UNIT], fall())
    expect(units.countOf(UNIT)).toBe(1)
    expect(units.countOf(OTHER)).toBe(0)
  })

  it('counts only the unit the fallen process traced its fall to, with the first line of the error', () => {
    const { units, records } = kept(1)
    units.fell([UNIT, OTHER], fall({ traced: { unit: OTHER, error: 'RangeError: deep\n  at x' } }))
    expect(units.countOf(UNIT)).toBe(0)
    expect(records).toEqual([
      expect.objectContaining({
        kind: 'unit-paused',
        unit: OTHER,
        interruptions: 1,
        falls: [expect.objectContaining({ basis: 'traced', error: 'RangeError: deep' })],
      }),
    ])
  })

  it('starts over once the holder finished the work: unrelated falls far apart do not add up', () => {
    const { units } = kept()
    units.fell([UNIT], fall())
    units.fell([UNIT], fall())
    workedThrough(units)
    units.fell([UNIT], fall())
    expect(units.countOf(UNIT)).toBe(1)
  })

  it('does not start over on a beat after the fall, before anyone said again it was at work on the unit', () => {
    const { units } = kept()
    units.heard([UNIT])
    units.fell([UNIT], fall())
    units.heard([])
    expect(units.countOf(UNIT)).toBe(1)
  })

  it('does not start over on a beat that comes before the new holder said it took the unit up', () => {
    const { units } = kept()
    units.fell([UNIT], fall())
    units.handed(UNIT)
    units.heard([])
    units.fell([UNIT], fall())
    expect(units.countOf(UNIT)).toBe(2)
  })
})

describe('pause and isolation', () => {
  it('pauses at the limit: the unit goes on to its holder told to write only the outcome, and is recorded', () => {
    const { units, records, lines } = kept()
    for (let at = 0; at < 3; at += 1) units.fell([UNIT], fall({ pid: 100 + at }))
    expect(units.pauseOf(UNIT)).toEqual({ interruptions: 3, traced: null })
    expect(units.answer(UNIT, 'read')).toEqual({
      kind: 'forward',
      pause: { interruptions: 3, traced: null },
    })
    expect(records).toEqual([
      expect.objectContaining({
        kind: 'unit-paused',
        unit: UNIT,
        interruptions: 3,
        falls: [100, 101, 102].map(pid => expect.objectContaining({ pid, basis: 'busy' })),
      }),
    ])
    expect(lines).toHaveLength(1)
  })

  it('is not paused below the limit: its holder is told nothing and the door sends it on as before', () => {
    const { units } = kept()
    units.fell([UNIT], fall())
    expect(units.pauseOf(UNIT)).toBeUndefined()
    expect(units.answer(UNIT, 'read')).toEqual({ kind: 'forward' })
    expect(units.isolated(UNIT)).toBe(false)
  })

  it('names the last fall and the error it was traced to, of all the falls it counted', () => {
    const { units, lines } = kept()
    for (const error of ['Error: one', 'Error: two', 'Error: three', 'Error: four'])
      units.fell([UNIT], fall({ traced: { unit: UNIT, error } }))
    expect(units.answer(UNIT, 'read')).toMatchObject({
      kind: 'isolated',
      last: { error: 'Error: four' },
    })
    expect(units.answer(UNIT, 'retry')).toEqual({
      kind: 'forward',
      pause: { interruptions: 4, traced: 'Error: four' },
    })
    expect(lines).toEqual([
      `daemon: the work of ${UNIT} was cut off 3 times in a row; its holder writes only the outcome`,
      `daemon: the holder of ${UNIT} fell while it wrote the outcome; no process opens it until a retry`,
    ])
  })

  it('is normal again, from zero, once the holder wrote the outcome', () => {
    const { units } = kept()
    for (let at = 0; at < 3; at += 1) units.fell([UNIT], fall())
    workedThrough(units)
    expect(units.pauseOf(UNIT)).toBeUndefined()
    expect(units.countOf(UNIT)).toBe(0)
    expect(units.answer(UNIT, 'read')).toEqual({ kind: 'forward' })
  })

  it('isolates a unit whose holder fell again while it wrote the outcome: every request is answered at the door', () => {
    const { units, records } = kept()
    for (let at = 0; at < 4; at += 1) units.fell([UNIT], fall({ pid: 100 + at }))
    expect(records.map(record => record['kind'])).toEqual(['unit-paused', 'unit-isolated'])
    expect(units.isolated(UNIT)).toBe(true)
    expect(units.isolated(OTHER)).toBe(false)
    expect(units.answer(UNIT, 'read')).toMatchObject({ kind: 'isolated', interruptions: 4 })
    expect(units.answer(UNIT, 'advance')).toMatchObject({ kind: 'isolated' })
  })

  it('lets one retry through an isolated unit as an outcome-only attempt; a fall leaves it isolated', () => {
    const { units } = kept()
    for (let at = 0; at < 4; at += 1) units.fell([UNIT], fall())
    expect(units.answer(UNIT, 'retry')).toEqual({
      kind: 'forward',
      pause: { interruptions: 4, traced: null },
    })
    units.fell([UNIT], fall())
    expect(units.answer(UNIT, 'read')).toMatchObject({ kind: 'isolated' })
    expect(units.answer(UNIT, 'retry')).toMatchObject({ kind: 'forward' })
    workedThrough(units)
    expect(units.answer(UNIT, 'read')).toEqual({ kind: 'forward' })
  })

  it('says a fall was the one the heartbeat judged, when it was', () => {
    const { units, records } = kept(1)
    units.fell([UNIT], fall({ judged: true, code: null, signal: 'SIGKILL' }))
    expect(records[0]?.['falls']).toEqual([
      expect.objectContaining({ judged: true, signal: 'SIGKILL', basis: 'busy' }),
    ])
  })
})
