import { describe, expect, it } from 'vitest'
import { UnitHanding } from '../src/unit-handing.ts'

const unit = { tenant: 'Tenant-A', session: 's1' }
const made = { ok: { version: 1 } }

function daemon(leaves: boolean | 'throws' = true) {
  const handing = new UnitHanding()
  const told: string[] = []
  const seen: boolean[] = []
  return {
    handing,
    told,
    seen,
    ports: {
      leaveNow: async () => {
        seen.push(handing.going(unit))
        if (leaves === 'throws') throw new Error('storage is gone')
        return leaves
      },
      tell: (named: string) => {
        seen.push(handing.going(unit))
        told.push(named)
      },
    },
  }
}

describe('a session the system makes for another process to drive', () => {
  it('starts nothing here from before it is made until it left, and the daemon hears of it once it is free', async () => {
    const { handing, told, seen, ports } = daemon()
    const answer = await handing.made(unit, ports, async () => {
      seen.push(handing.going(unit))
      return made
    })
    expect(answer).toBe(made)
    expect(seen).toEqual([true, true, false])
    expect(told).toEqual(['tenant-a/s1'])
  })

  it.each([false, 'throws'] as const)(
    'stays and starts here when it cannot leave (%s)',
    async leaves => {
      const { handing, told, ports } = daemon(leaves)
      expect(await handing.made(unit, ports, async () => made)).toBe(made)
      expect(told).toEqual([])
      expect(handing.going(unit)).toBe(false)
    },
  )

  it('one that was not made, or whose fate is not known, is given to nobody', async () => {
    const { handing, told, seen, ports } = daemon()
    const failed = { failure: { kind: 'commit-unknown' } }
    expect(await handing.made(unit, ports, async () => failed)).toBe(failed)
    await expect(
      handing.made(unit, ports, () => Promise.reject(new Error('fell'))),
    ).rejects.toThrow('fell')
    expect([told, seen, handing.going(unit)]).toEqual([[], [], false])
  })
})
