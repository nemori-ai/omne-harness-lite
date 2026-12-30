import { describe, expect, it, vi } from 'vitest'
import type { SlotStatus } from '../src/route-table.ts'
import { UnitHanding } from '../src/unit-handing.ts'
import { UnitPlacing } from '../src/unit-placing.ts'

const unit = { tenant: 'tenant-a', session: 's1' }
const made = { ok: { version: 1 } }

function worker() {
  const handing = new UnitHanding()
  const did: string[] = []
  const late: (() => void)[] = []
  const ports = {
    tell: (named: string) => void did.push(`told ${named}`),
    stays: () => void did.push(handing.going(unit) ? 'started too soon' : 'started'),
    after: (_ms: number, then: () => void) => void late.push(then),
  }
  return { handing, did, late, ports }
}

describe('a session the system makes, in the worker that made it', () => {
  it('is driven by nobody from before it is made until the daemon says that it stays', async () => {
    const { handing, did, ports } = worker()
    await handing.made(unit, ports, async () => {
      did.push(`going ${String(handing.going(unit))}`)
      return made
    })
    expect([did, handing.going(unit)]).toEqual([['going true', 'told tenant-a/s1'], true])
    handing.stays(unit)
    handing.stays(unit)
    expect(did.slice(2)).toEqual(['started'])
  })

  it('starts where it is when no word comes, and not once more when one came', async () => {
    const { handing, did, late, ports } = worker()
    await handing.made(unit, ports, async () => made)
    late[0]?.()
    expect(did).toEqual(['told tenant-a/s1', 'started'])
    late[0]?.()
    expect(did).toHaveLength(2)
  })

  it('leaves once nothing reads it any more, and never starts here after that', async () => {
    const { handing, did, late, ports } = worker()
    await handing.made(unit, ports, async () => made)
    let asked = 0
    const gone = await handing.leaves(
      unit,
      async () => (asked += 1) === 3,
      async () => undefined,
    )
    late[0]?.()
    expect([gone, asked, handing.going(unit), did]).toEqual([true, 3, false, ['told tenant-a/s1']])
  })

  it('one that cannot leave waits for the word; a unit at rest is asked once', async () => {
    const { handing, ports } = worker()
    const refuses = vi.fn(async () => false)
    expect(await handing.leaves(unit, refuses, async () => undefined)).toBe(false)
    expect(refuses).toHaveBeenCalledTimes(1)
    await handing.made(unit, ports, async () => made)
    expect(await handing.leaves(unit, refuses, async () => undefined)).toBe(false)
    expect(handing.going(unit)).toBe(true)
  })

  it('one that was not made here, or whose fate is not known, is told of to nobody, and what came for it meanwhile starts', async () => {
    const { handing, did, ports } = worker()
    // Another process makes the same session at the same moment, and it is handed over here before this one hears that it is there.
    await handing.made(unit, ports, async () => {
      did.push(`taken up while going ${String(handing.going(unit))}`)
      return { failure: { kind: 'conflict' } }
    })
    expect([did, handing.going(unit)]).toEqual([['taken up while going true', 'started'], false])
    const fell = handing.made(unit, ports, () => Promise.reject(new Error('fell')))
    await expect(fell).rejects.toThrow('fell')
    expect([did.slice(2), handing.going(unit)]).toEqual([['started'], false])
  })
})

function daemon(over: Readonly<{ starts?: boolean; leaves?: boolean }> = {}) {
  const status = new Map<number, SlotStatus>(
    [1, 2, 3].map(slot => [slot, slot === 1 ? 'up' : 'cold']),
  )
  const drives = new Map<string, number>()
  const did: string[] = []
  const placing = new UnitPlacing({
    slots: [1, 2, 3],
    status: slot => status.get(slot) ?? 'cold',
    busyAt: 2,
    write: () => undefined,
    start: async slot => {
      did.push(`start ${String(slot)}`)
      if (status.get(slot) === 'cold') status.set(slot, 'starting')
      await new Promise(resolve => setTimeout(resolve, 5))
      status.set(slot, over.starts === false ? 'down' : 'up')
      return over.starts !== false
    },
    leave: async (slot, named) => {
      if ([...status.values()].every(each => each !== 'up') || status.get(2) !== 'up')
        did.push(`${named} left with nowhere to go`)
      return over.leaves !== false
    },
    adopt: (slot, named) => void drives.set(named, slot),
    stay: (slot, named) => void drives.set(named, slot),
    interruptions: { handed: () => undefined, isolated: () => false, pauseOf: () => undefined },
  })
  const make = (count: number) =>
    Promise.all(Array.from({ length: count }, (_, at) => placing.made(1, `t/s${String(at)}`)))
  const load = () => [1, 2, 3].map(slot => [...drives.values()].filter(at => at === slot).length)
  return { did, make, load }
}

describe('where the daemon has a made session driven', () => {
  it('spreads a swarm over the workers, starting them first, and drives each session once', async () => {
    const { did, make, load } = daemon()
    await make(6)
    expect(load()).toEqual([2, 2, 2])
    expect(new Set(did)).toEqual(new Set(['start 2', 'start 3']))
  })

  it('leaves one session where it was made while that worker has room, and starts nothing', async () => {
    const { did, make, load } = daemon()
    await make(1)
    expect([load(), did]).toEqual([[1, 0, 0], []])
  })

  it.each([{ starts: false }, { leaves: false }])(
    'has every session driven by its maker when it cannot go elsewhere (%j)',
    async over => {
      const { make, load } = daemon(over)
      await make(4)
      expect(load()).toEqual([4, 0, 0])
    },
  )

  it('goes on spreading over full workers', async () => {
    const { make, load } = daemon()
    await make(12)
    expect(load()).toEqual([4, 4, 4])
  })
})
