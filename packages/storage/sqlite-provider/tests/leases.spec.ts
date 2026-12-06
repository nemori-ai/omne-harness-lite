import { describe, expect, it } from 'vitest'
import { Leases } from '../src/leases.ts'

const session = 'session-unit-1'
const a = { worker: 'worker-2' }
const b = { worker: 'worker-3' }

describe('the leases of transaction domains', () => {
  it('opens a free domain and gives it epoch 1', () => {
    const leases = new Leases()
    expect(leases.open(session, 'worker-2', a)).toEqual({ kind: 'opened', epoch: 1 })
  })

  it('answers held to the same holder asking twice, with the same epoch', () => {
    const leases = new Leases()
    leases.open(session, 'worker-2', a)
    expect(leases.open(session, 'worker-2', a)).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
  })

  it('answers held to another holder, with the epoch and the one holding it', () => {
    const leases = new Leases()
    leases.open(session, 'worker-2', a)
    expect(leases.open(session, 'worker-3', b)).toEqual({
      kind: 'held',
      epoch: 1,
      owner: 'worker-2',
    })
  })

  it('gives the next opener epoch 2 once the holder let go', () => {
    const leases = new Leases()
    leases.open(session, 'worker-2', a)
    expect(leases.close(session, a)).toBe(true)
    expect(leases.open(session, 'worker-3', b)).toEqual({ kind: 'opened', epoch: 2 })
  })

  it('releases every domain of a holder that went away', () => {
    const leases = new Leases()
    leases.open(session, 'worker-2', a)
    leases.open('slot-unit-1', 'worker-2', a)
    leases.drop(a)
    expect(leases.open(session, 'worker-3', b)).toEqual({ kind: 'opened', epoch: 2 })
    expect(leases.open('slot-unit-1', 'worker-3', b)).toEqual({ kind: 'opened', epoch: 2 })
  })

  it('admits a commit to a leased domain only from its holder, at its epoch', () => {
    const leases = new Leases()
    leases.open(session, 'worker-2', a)
    expect(leases.admits(session, a, 1)).toBe(true)
    expect(leases.admits(session, a, undefined)).toBe(true)
    expect(leases.admits(session, a, 2)).toBe(false)
    expect(leases.admits(session, b, 1)).toBe(false)
    expect(leases.admits(session, b, undefined)).toBe(false)
  })

  it('refuses the earlier holder once another one opened the domain', () => {
    const leases = new Leases()
    leases.open(session, 'worker-2', a)
    leases.drop(a)
    leases.open(session, 'worker-3', b)
    expect(leases.admits(session, a, 1)).toBe(false)
    expect(leases.admits(session, a, undefined)).toBe(false)
    expect(leases.admits(session, b, 2)).toBe(true)
  })

  it('admits a commit that names no epoch to a domain nobody leased, and refuses one that names an epoch', () => {
    const leases = new Leases()
    expect(leases.admits('nobody-leased-this', a, undefined)).toBe(true)
    expect(leases.admits('nobody-leased-this', a, 7)).toBe(false)
    leases.open(session, 'worker-2', a)
    leases.drop(a)
    expect(leases.admits(session, a, 1)).toBe(false)
    expect(leases.admits(session, a, undefined)).toBe(true)
  })

  it('only lets the holder close its own domain', () => {
    const leases = new Leases()
    leases.open(session, 'worker-2', a)
    expect(leases.close(session, b)).toBe(false)
    expect(leases.held(session)).toEqual({ epoch: 1, owner: 'worker-2' })
  })
})
