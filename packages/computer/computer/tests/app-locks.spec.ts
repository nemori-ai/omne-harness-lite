import { expect, it } from 'vitest'
import { AppLocks, isAppLock } from '../src/app-locks.ts'
import { NotOnDisk } from '../src/sides.ts'

/** The disk, the clock and those who are told, each as the test has it. */
function around(scopes: readonly string[] = []) {
  const disk = new Map<string, readonly string[]>()
  const waits: { ms: number; go: () => void }[] = []
  const told: string[] = []
  const now = {
    fails: false,
    writes: true,
    hears: (_scope: string): boolean | Promise<boolean> => true,
    changed: 0,
    cuts: 0,
  }
  const locks = new AppLocks({
    account: {
      lock: async (name, owed) => {
        if (now.fails) throw new Error('no disk')
        if (!now.writes) return false
        if (owed === null) disk.delete(name)
        else disk.set(name, owed)
        return true
      },
    },
    timers: {
      now: () => 0,
      after: (ms, go) => {
        waits.push({ ms, go })
        return () => undefined
      },
    },
    tenure: 't',
    cut: () => ((now.cuts += 1), { scopes, over: Promise.resolve() }),
    tell: async scope => (told.push(scope), now.hears(scope)),
    changed: () => void (now.changed += 1),
  })
  const later = async () => {
    for (const { go } of waits.splice(0)) go()
    await settled()
  }
  return { locks, disk, waits, told, now, later }
}
const settled = () => new Promise(done => setTimeout(done))

it('locks once, however often it is pressed', async () => {
  const { locks, disk, now } = around()
  await Promise.all([locks.lock('r'), locks.lock('r')])
  await locks.lock('r')
  expect([...disk.keys()].filter(isAppLock)).toHaveLength(1)
  expect(now.cuts).toBe(1)
  expect(locks.runs).toEqual(['r'])
})

it('is off only once it is off the disk, and says so', async () => {
  const { locks, disk, now, later } = around()
  await locks.lock('r')
  now.changed = 0
  now.writes = false
  const off = locks.unlock('r')
  await settled()
  expect([locks.has('r'), disk.size, now.changed]).toEqual([true, 1, 0])
  now.writes = true
  await later()
  await off
  expect([locks.has('r'), disk.size, now.changed]).toEqual([false, 0, 1])
  await expect(locks.unlock('r')).resolves.toBeUndefined()
})

it('is another lock when it is put on again', async () => {
  const { locks, disk } = around()
  await locks.lock('r')
  const [first] = disk.keys()
  const off = locks.unlock('r')
  await Promise.all([off, locks.lock('r')])
  expect(locks.has('r')).toBe(true)
  expect([...disk.keys()]).not.toEqual([first])
})

it('tells each of them until each has heard, and nobody twice', async () => {
  const { locks, disk, waits, told, now, later } = around(['a', 'b'])
  now.hears = scope => scope === 'a'
  await locks.lock('r')
  await settled()
  expect([told, [...disk.values()]]).toEqual([['a', 'b'], [['b']]])
  expect(waits.map(({ ms }) => ms)).toEqual([5_000])
  now.hears = () => true
  await later()
  expect([told, [...disk.values()]]).toEqual([['a', 'b', 'b'], [[]]])
  expect(waits).toEqual([])
})

it('tells nobody any more once it is off', async () => {
  const { locks, disk, told, now, later } = around(['a'])
  now.hears = () => false
  await locks.lock('r')
  await settled()
  await locks.unlock('r')
  await later()
  expect([told, disk.size]).toEqual([['a'], 0])
})

it('does not come back with one who was being told while it was taken off', async () => {
  const { locks, disk, now } = around(['a'])
  const { promise, resolve } = Promise.withResolvers<boolean>()
  now.hears = () => promise
  await locks.lock('r')
  await settled()
  await locks.unlock('r')
  resolve(true)
  await settled()
  expect(disk.size).toBe(0)
})

it('goes on telling whom the last keeper had not told', async () => {
  const { locks, disk, told } = around()
  locks.read({ 'app|r|0.1': ['a'] })
  await settled()
  expect(locks.has('r')).toBe(true)
  expect([told, [...disk]]).toEqual([['a'], [['app|r|0.1', []]]])
})

it('gives up on the disk with whoever keeps it', async () => {
  const { locks, now, later } = around()
  now.writes = false
  const put = locks.lock('r')
  const failed = expect(put).rejects.toBeInstanceOf(NotOnDisk)
  await settled()
  locks.over = true
  await later()
  await failed
})

it('takes a failure for no answer: neither locked on the disk nor told', async () => {
  const { locks, disk, waits, told, now, later } = around(['a'])
  now.fails = true
  now.hears = () => Promise.reject(new Error('gone'))
  const put = locks.lock('r')
  await settled()
  expect([disk.size, waits.map(({ ms }) => ms)]).toEqual([0, [1_000]])
  now.fails = false
  await later()
  await put
  await settled()
  expect([told, [...disk.values()]]).toEqual([['a'], [['a']]])
  expect(waits.map(({ ms }) => ms)).toEqual([5_000])
})
