import fc from 'fast-check'
import { expect, it } from 'vitest'
import {
  movedReadings,
  SESSION_ENTRY_KINDS,
  SESSION_READINGS,
  type SessionRevision,
} from '@omne-harness/session-contract'
import { Movements } from '../src/moved-at.ts'

const revision = (value: number) => String(value) as SessionRevision
const commits = fc.array(fc.subarray([...SESSION_ENTRY_KINDS], { maxLength: 4 }), { maxLength: 30 })

/** Where each reading last moved, by the log itself. */
const truth = (log: readonly (readonly string[])[], from: number) =>
  SESSION_READINGS.map(reading =>
    log.reduce(
      (last, kinds, at) =>
        at + 1 > from && movedReadings(kinds).includes(reading) ? at + 1 : last,
      from,
    ),
  )
const told = (movements: Movements) =>
  SESSION_READINGS.map(reading => Number(movements.at[reading]))

it('every commit heard of in order: each reading moved exactly where the log last moved it', () => {
  fc.assert(
    fc.property(commits, fc.nat(30), (log, opened) => {
      const from = Math.min(opened, log.length)
      const movements = new Movements()
      movements.seen(revision(from))
      log.forEach((kinds, at) => at + 1 > from && movements.heard(revision(at + 1), kinds))
      expect(told(movements)).toEqual(truth(log, from))
    }),
  )
})

it('commits lost, told twice or out of order: once the log is looked at, no reading is said to stand where it moved on', () => {
  const order = fc.array(fc.nat(29), { maxLength: 60 })
  fc.assert(
    fc.property(commits, order, (log, heard) => {
      const movements = new Movements()
      movements.seen(revision(0))
      for (const at of heard) if (at < log.length) movements.heard(revision(at + 1), log[at]!)
      movements.seen(revision(log.length))
      const at = told(movements)
      truth(log, 0).forEach((moved, index) => expect(at[index]).toBeGreaterThanOrEqual(moved))
    }),
  )
})
