import { expect, it } from 'vitest'
import { AppLocks } from '../src/app-locks.ts'
import type { DesktopAccount } from '../src/account.ts'
import { InStep, NotOnDisk } from '../src/in-step.ts'
import { WaysOff } from '../src/seat.ts'
import { Sides, type KeptSide } from '../src/sides.ts'

const settled = () => new Promise(done => setTimeout(done))
function world() {
  const waits: (() => void)[] = []
  const timers = {
    now: () => 0,
    after: (_: number, go: () => void) => {
      waits.push(go)
      return () => void waits.splice(waits.indexOf(go), 1)
    },
  }
  const later = async () => {
    for (const go of waits.splice(0)) go()
    await settled()
  }
  return { timers, later }
}

it('answers whoever locks an application only after the last key has gone by, also the second', async () => {
  const { timers } = world()
  const last = Promise.withResolvers<void>()
  const locks = new AppLocks({
    account: { lock: async () => true },
    timers,
    tenure: 't',
    cut: () => ({ scopes: [], over: last.promise }),
    tell: async () => true,
    changed: () => undefined,
  })
  const answered: string[] = []
  const all = ['first', 'second'].map(who => locks.lock('r').then(() => answered.push(who)))
  await settled()
  expect(answered).toEqual([])
  last.resolve()
  await Promise.all(all)
  expect(answered).toHaveLength(2)
})

it('keeps a way open that was opened again while the disk did not take that it was off', async () => {
  const { timers, later } = world()
  const disk = new Map<string, string>()
  let takes = false
  const account: Pick<DesktopAccount, 'way'> = {
    way: async (way, what) => {
      if (!takes) return false
      if (what === null) disk.delete(way)
      else disk.set(way, what)
      return true
    },
  }
  const off = new WaysOff(account as DesktopAccount, timers)
  off.touched({ key: 'app', version: '1', system: '27' }, { cell: 'native type' }, 'front')
  await settled()
  takes = true
  expect(await off.reopen('native type', null)).toBe(true)
  await later()
  expect([...disk]).toEqual([])
})

function sidesOf() {
  const { timers, later } = world()
  const disk = new Map<string, KeptSide>()
  const now = { takes: true }
  const sides = new Sides({
    account: {
      side: async (window, row) => {
        if (!now.takes) return false
        if (row === null) disk.delete(window)
        else disk.set(window, row)
        return true
      },
    },
    timers,
    tenure: 't',
    cut: async () => undefined,
    ownerOf: () => 's',
    tell: async () => 'heard',
    close: async () => true,
    changed: () => undefined,
  })
  return { sides, disk, now, later }
}

it('keeps for the person a window that was thought to be closed and is taken again', async () => {
  const { sides, disk, now, later } = sidesOf()
  await sides.take('w', null)
  now.takes = false
  sides.closed('w')
  await settled()
  now.takes = true
  const taken = sides.take('w', null)
  await later()
  await taken
  expect(disk.get('w')?.hold.holder).toBe('person')
})

it('leaves nothing on the disk of a window that closed and is used again by its agent', async () => {
  const { sides, disk, now, later } = sidesOf()
  await sides.take('w', null)
  now.takes = false
  sides.closed('w')
  await settled()
  sides.widened(() => true)
  now.takes = true
  const unlocked = sides.unlock('w')
  await later()
  await unlocked
  expect([...disk]).toEqual([])
})

it('writes one row at a time, the last that is wanted, and again what may have been done', async () => {
  const { timers, later } = world()
  const written: string[] = []
  const answers: PromiseWithResolvers<boolean>[] = []
  const disk = new InStep<number>((name, value) => {
    written.push(`${name} ${String(value)}`)
    const answer = Promise.withResolvers<boolean>()
    answers.push(answer)
    return answer.promise
  }, timers)
  disk.read('a', 1)
  await disk.put('a', 1)
  await disk.there('b')
  await disk.put('b', null)
  expect(written).toEqual([])

  const all = [disk.put('a', 2), disk.put('a', 3), disk.put('b', 9)]
  expect(written).toEqual(['a 2', 'b 9'])
  answers[0]!.resolve(true)
  answers[1]!.resolve(true)
  await settled()
  expect(written).toEqual(['a 2', 'b 9', 'a 3'])
  // It may be on the disk or not: to go back to what was there before takes another write.
  answers[2]!.reject(new Error('no answer'))
  await settled()
  const back = disk.put('a', 2)
  expect(written).toHaveLength(3)
  await later()
  expect(written[3]).toBe('a 2')
  answers[3]!.resolve(true)
  await Promise.all([...all, back])
})

it('says that it is not on the disk to all who wait when another keeps it', async () => {
  const { timers, later } = world()
  const disk = new InStep<number>(async () => false, timers)
  const before = expect(disk.put('a', 1)).rejects.toBeInstanceOf(NotOnDisk)
  await settled()
  disk.end()
  await before
  await expect(disk.there('a')).rejects.toBeInstanceOf(NotOnDisk)
  await expect(disk.put('c', 1)).rejects.toBeInstanceOf(NotOnDisk)
  await later()
})

it('writes nothing of what it only read, and tells nobody once another keeps it', async () => {
  const { timers, later } = world()
  const [written, told]: [string[], string[]] = [[], []]
  const hears = Promise.withResolvers<boolean>()
  const locks = new AppLocks({
    account: { lock: async name => (written.push(name), true) },
    timers,
    tenure: 't',
    cut: () => ({ scopes: [], over: Promise.resolve() }),
    tell: async scope => (told.push(scope), hears.promise),
    changed: () => undefined,
  })
  locks.read({ 'app|r|0.1': ['a', 'b'] })
  const sides = new Sides({
    account: { side: async window => (written.push(window), true) },
    timers,
    tenure: 't',
    cut: async () => undefined,
    ownerOf: () => 's',
    tell: async () => 'heard',
    close: async () => true,
    changed: () => undefined,
  })
  const hold = { holder: 'agent', locked: true } as const
  sides.read({ w: { hold, word: null, interrupted: false, returnAfterMs: null } })
  await settled()
  expect([written, told]).toEqual([[], ['a']])
  locks.end()
  hears.resolve(true)
  await later()
  expect([written, told]).toEqual([[], ['a']])
})
