import { createStrikes } from '@omne-harness/plugin-host-local'
import { describe, expect, it } from 'vitest'

function counted(limit = 3) {
  const halted: string[] = []
  const strikes = createStrikes({
    limit,
    halt: (tenant, name, version, reason) =>
      void halted.push(`${tenant} ${name}@${version}: ${reason}`),
  })
  return { strikes, halted }
}

describe('the calls of each version of each plugin of each tenant, counted in a row (T2)', () => {
  it('halts at the limit, once, saying how many; an answer clears the count', () => {
    const { strikes, halted } = counted()
    strikes.settled('alice', 'tidy', 'v1', 'threw', false)
    strikes.settled('alice', 'tidy', 'v1', 'timed-out', false)
    strikes.settled('alice', 'tidy', 'v1', 'answered', false)
    strikes.settled('alice', 'tidy', 'v1', 'threw', false)
    strikes.settled('alice', 'tidy', 'v1', 'threw', false)
    expect(halted).toEqual([])
    strikes.settled('alice', 'tidy', 'v1', 'timed-out', false)
    strikes.settled('alice', 'tidy', 'v1', 'threw', false)
    expect(halted).toEqual([
      'alice tidy@v1: its calls failed 3 times in a row (each threw or ran past its time limit)',
    ])
  })

  it('does not count a call another call took down, or one that found the plugin gone or the domain not there', () => {
    const { strikes, halted } = counted(2)
    strikes.settled('alice', 'tidy', 'v1', 'threw', false)
    for (const kind of ['terminated', 'closed', 'unavailable'] as const)
      strikes.settled('alice', 'tidy', 'v1', kind, false)
    expect(halted).toEqual([])
    strikes.settled('alice', 'tidy', 'v1', 'threw', false)
    expect(halted).toHaveLength(1)
  })

  it('neither counts nor clears a failure that came of what the host did not give; an answer clears all the same', () => {
    const { strikes, halted } = counted(2)
    strikes.settled('alice', 'tidy', 'v1', 'threw', false)
    for (const kind of ['threw', 'timed-out'] as const)
      strikes.settled('alice', 'tidy', 'v1', kind, true)
    expect(halted).toEqual([])
    strikes.settled('alice', 'tidy', 'v1', 'answered', true)
    strikes.settled('alice', 'tidy', 'v1', 'threw', false)
    expect(halted).toEqual([])
    strikes.settled('alice', 'tidy', 'v1', 'threw', true)
    strikes.settled('alice', 'tidy', 'v1', 'threw', false)
    expect(halted).toHaveLength(1)
  })

  it('keeps tenants, plugins and versions apart; a version no longer loaded forgets its count', () => {
    const { strikes, halted } = counted(2)
    strikes.settled('alice', 'tidy', 'v1', 'threw', false)
    strikes.settled('bob', 'tidy', 'v1', 'threw', false)
    strikes.settled('alice', 'tidy', 'v2', 'threw', false)
    strikes.settled('alice', 'other', 'v1', 'threw', false)
    expect(halted).toEqual([])
    strikes.clear('alice', 'tidy', 'v1')
    strikes.settled('alice', 'tidy', 'v1', 'threw', false)
    expect(halted).toEqual([])
  })
})
