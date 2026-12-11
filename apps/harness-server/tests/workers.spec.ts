import { describe, expect, it } from 'vitest'
import { distributionSchema } from '../src/config-schema.ts'
import {
  defaultWorkers,
  labelOf,
  poisonOf,
  RestartLog,
  settledWorkers,
  workersOf,
} from '../src/workers.ts'

const GB = 1024 ** 3

describe('how many workers a daemon runs', () => {
  it('is what the distribution says, and one when it says nothing', () => {
    expect(workersOf({ profile: 'daemon', workers: 4, rows: [] })).toBe(4)
    expect(workersOf({ profile: 'daemon', rows: [] })).toBe(1)
    expect(workersOf(null)).toBe(1)
  })

  it('settles the count once for a daemon: what the distribution says, else what the machine holds, and writes it in', () => {
    const machine = { cores: 14, memoryBytes: 48 * GB }
    expect(settledWorkers({ profile: 'daemon', workers: 2, rows: [] }, machine)).toEqual({
      workers: 2,
      distribution: { profile: 'daemon', workers: 2, rows: [] },
    })
    const unsaid = settledWorkers({ profile: 'daemon', rows: [] }, machine)
    expect(unsaid).toEqual({
      workers: 6,
      distribution: { profile: 'daemon', rows: [], workers: 6 },
    })
    expect(workersOf(unsaid.distribution)).toBe(6)
    expect(settledWorkers({ profile: 'daemon', workers: 0 }, machine)).toEqual({
      workers: 6,
      distribution: { profile: 'daemon', workers: 6 },
    })
    expect(settledWorkers({ profile: 'daemon', workers: 500 }, machine).workers).toBe(64)
  })

  it.each([
    [14, 48, 6],
    [8, 16, 2],
    [16, 64, 7],
    [8, 8, 1],
    [12, 32, 4],
    [12, 24, 3],
    [8, 64, 3],
    [2, 4, 1],
    [1, 1, 1],
    [64, 512, 31],
    [132, 2048, 64],
  ])(
    'by default on %i cores and %i GB is %i: the smaller of two cores each after two are left out, and what a quarter of the memory holds',
    (cores, gigabytes, workers) => {
      expect(defaultWorkers({ cores, memoryBytes: gigabytes * GB })).toBe(workers)
    },
  )
})

describe('how often a child may come back', () => {
  it('stops a worker at the sixth fall in a row before it stayed up ten seconds, however long each start takes', () => {
    let now = 0
    const log = new RestartLog(() => now)
    const worker = { role: 'worker', slot: 2 } as const
    for (let fall = 1; fall <= 5; fall += 1) {
      now += 3500
      expect(log.allows(worker), `fall ${String(fall)}`).toBe(true)
      now += 3500
      log.ready(worker)
    }
    now += 9_999
    expect(log.allows(worker)).toBe(false)
  })

  it('counts from one again once a worker stayed up ten seconds, and counts each slot by itself', () => {
    let now = 0
    const log = new RestartLog(() => now)
    const one = { role: 'worker', slot: 1 } as const
    for (let fall = 0; fall < 5; fall += 1) expect(log.allows(one)).toBe(true)
    expect(log.allows({ role: 'worker', slot: 2 })).toBe(true)
    log.ready(one)
    now += 10_000
    expect(log.allows(one)).toBe(true)
    for (let fall = 0; fall < 4; fall += 1) expect(log.allows(one)).toBe(true)
    expect(log.allows(one)).toBe(false)
  })

  it('counts a fall of a child that has not accepted since it last fell, however long ago that was', () => {
    let now = 0
    const log = new RestartLog(() => now)
    const worker = { role: 'worker', slot: 1 } as const
    for (let fall = 0; fall < 5; fall += 1) {
      now += 60_000
      expect(log.allows(worker)).toBe(true)
    }
    now += 60_000
    expect(log.allows(worker)).toBe(false)
  })

  it('takes the children that run when it begins as up since then', () => {
    let now = 0
    const log = new RestartLog(() => now)
    now = 9_999
    for (let fall = 0; fall < 5; fall += 1)
      expect(log.allows({ role: 'worker', slot: 1 })).toBe(true)
    expect(log.allows({ role: 'worker', slot: 1 })).toBe(false)
    const later = new RestartLog(() => now)
    now += 10_000
    expect(later.allows({ role: 'worker', slot: 1 })).toBe(true)
  })

  it('stops the storage service at the fourth fall in a row before it stayed up a minute', () => {
    let now = 0
    const log = new RestartLog(() => now)
    for (let fall = 0; fall < 3; fall += 1) {
      now += 15_000
      expect(log.allows({ role: 'storage' })).toBe(true)
      log.ready({ role: 'storage' })
    }
    now += 59_999
    expect(log.allows({ role: 'storage' })).toBe(false)
  })

  it('names a child by its role, and by its slot when it has one', () => {
    expect(labelOf({ role: 'storage' })).toBe('storage')
    expect(labelOf({ role: 'worker', slot: 0 })).toBe('worker 0')
  })
})

describe('what counts as a worker count the distribution said', () => {
  const machine = { cores: 14, memoryBytes: 48 * GB }

  it('takes one worker as said, not as unsaid', () => {
    expect(settledWorkers({ workers: 1 }, machine).workers).toBe(1)
  })

  it('reads nothing from what is not a whole number of at least one, or from no object at all', () => {
    for (const workers of ['4', 2.5, 0, -1, Number.NaN, null])
      expect(settledWorkers({ workers }, machine).workers, String(workers)).toBe(6)
    expect(workersOf(undefined)).toBe(1)
    expect(workersOf('workers')).toBe(1)
    expect(settledWorkers(undefined, machine)).toEqual({ workers: 6, distribution: { workers: 6 } })
    expect(settledWorkers('ab', machine)).toEqual({ workers: 6, distribution: { workers: 6 } })
  })
})

describe('after how many falls a unit is paused', () => {
  it('is three within ten minutes when the distribution says nothing, and what it says otherwise', () => {
    expect(poisonOf({ rows: [] })).toEqual({ max: 3, withinMs: 600_000 })
    for (const unsaid of [
      null,
      undefined,
      { unitPause: { falls: 2 } },
      { unitPause: { withinSeconds: 90 } },
    ])
      expect(poisonOf(unsaid)).toEqual({ max: 3, withinMs: 600_000 })
    expect(poisonOf({ unitPause: { falls: 2, withinSeconds: 90 } })).toEqual({
      max: 2,
      withinMs: 90_000,
    })
  })

  it('is a setting of the distribution: whole numbers of at least one, both of them, and nothing else beside them', () => {
    const schema = distributionSchema([])
    const said = (unitPause: unknown) => schema.safeParse({ rows: [], unitPause }).success
    const placing = (callPlacement: unknown) =>
      schema.safeParse({ rows: [], callPlacement }).success
    expect([
      placing({ enabled: true, queueBound: 16 }),
      placing({ enabled: false, queueBound: 0 }),
      placing({ enabled: true }),
      placing({ enabled: true, queueBound: -1 }),
      placing({ enabled: true, queueBound: 16, slots: 2 }),
    ]).toEqual([true, true, false, false, false])
    const slots = (workerSlots: unknown) => schema.safeParse({ rows: [], workerSlots }).success
    expect([
      slots({ total: 40 }),
      slots({ total: 0 }),
      slots({ total: 2.5 }),
      slots({}),
      slots({ total: 40, floor: 5 }),
    ]).toEqual([true, false, false, false, false])
    expect(said({ falls: 1, withinSeconds: 1 })).toBe(true)
    expect(schema.safeParse({ rows: [] }).success).toBe(true)
    for (const refused of [
      { falls: 0, withinSeconds: 60 },
      { falls: 3, withinSeconds: 0 },
      { falls: 1.5, withinSeconds: 60 },
      { falls: 3 },
      { withinSeconds: 60 },
      { falls: 3, withinSeconds: 60, other: 1 },
    ])
      expect(said(refused)).toBe(false)
  })
})
