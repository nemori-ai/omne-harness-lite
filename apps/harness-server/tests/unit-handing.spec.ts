import { describe, expect, it, vi } from 'vitest'
import { UnitHanding } from '../src/unit-handing.ts'

const unit = { tenant: 'Tenant-A', session: 's1' }
const made = { ok: { version: 1 } }

function daemon(leaves: boolean | 'throws' | 'third' = true) {
  const handing = new UnitHanding()
  const told: string[] = []
  const seen: boolean[] = []
  const stayed: string[] = []
  let asked = 0
  return {
    handing,
    told,
    seen,
    stayed,
    ports: {
      after: async () => undefined,
      stays: () => void stayed.push(handing.going(unit) ? 'too soon' : 'here'),
      leaveNow: async () => {
        seen.push(handing.going(unit))
        if (leaves === 'throws') throw new Error('storage is gone')
        asked += 1
        return leaves === 'third' ? asked === 3 : leaves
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
    await vi.waitFor(() => expect(told).toHaveLength(1))
    expect(seen).toEqual([true, true, false])
    expect(told).toEqual(['tenant-a/s1'])
  })

  it.each([false, 'throws'] as const)(
    'stays and starts here when it cannot leave (%s)',
    async leaves => {
      const { handing, told, stayed, ports } = daemon(leaves)
      expect(await handing.made(unit, ports, async () => made)).toBe(made)
      await vi.waitFor(() => expect(stayed).toEqual(['here']))
      expect(told).toEqual([])
      expect(handing.going(unit)).toBe(false)
    },
  )

  it('one that something still reads leaves a moment later', async () => {
    const { handing, told, stayed, ports } = daemon('third')
    await handing.made(unit, ports, async () => made)
    await vi.waitFor(() => expect(told).toEqual(['tenant-a/s1']))
    expect(stayed).toEqual([])
  })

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
