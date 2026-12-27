import { expect, it } from 'vitest'
import { AppLocks } from '../src/app-locks.ts'
import { Sides, type KeptSide } from '../src/sides.ts'

/** The same numbers for the same seed, so that a run that fails can be run again. */
function chance(seed: number) {
  let state = seed + 1
  const below = (most: number) => {
    state = (Math.imul(state, 48271) >>> 0) % 2147483647
    return state % most
  }
  return { below, one: <T>(all: readonly T[]): T => all[below(all.length)]! }
}
const WINDOWS = ['w1', 'w2']
const RUNS = ['r1', 'r2']

/** A person who takes, locks and gives back faster than the disk answers, a disk that fails, or does it and does not say so,
 * and sessions that do not hear at once: whatever comes first, what is told is on the disk, and the disk ends as it is. */
async function live(seed: number) {
  const { below, one } = chance(seed)
  const wrong: string[] = []
  const waits = new Set<() => void>()
  const sidesOnDisk = new Map<string, KeptSide>()
  const locksOnDisk = new Map<string, readonly string[]>()
  let isWell = false
  const slowly = async () => {
    for (let turns = below(6); turns > 0; turns -= 1) await new Promise(setImmediate)
  }
  const writes = async <V>(disk: Map<string, V>, key: string, value: V | null) => {
    await slowly()
    const how = isWell ? 2 : below(4)
    if (how === 0) return false
    if (value === null) disk.delete(key)
    else disk.set(key, value)
    if (how === 1) throw new Error('it was done, and nobody said so')
    return true
  }
  const timers = {
    now: () => 0,
    after: (_: number, go: () => void) => {
      waits.add(go)
      return () => void waits.delete(go)
    },
  }
  /** A session takes what comes under a name it knows for the same word, and does not hear it as another. */
  const heard = new Set<string>()
  const passes = () => {
    const due = [...waits]
    for (const go of due) if (waits.delete(go)) go()
  }
  /** What was cut before and still types is cut with the next: it is over when all of it is. */
  const types = new Map<string, Promise<unknown>>()
  const cuts = (what: string) => {
    const over = Promise.all([types.get(what), slowly()]).then(() => {
      if (types.get(what) === over) types.delete(what)
    })
    types.set(what, over)
    return over
  }
  const sides = new Sides({
    account: { side: (window, row) => writes(sidesOnDisk, window, row) },
    timers,
    tenure: 't',
    cut: window => cuts(window),
    ownerOf: () => 's',
    tell: async (_, { name, window }) => {
      if (types.has(window)) wrong.push(`${name} before the last key`)
      if (sidesOnDisk.get(window)?.word?.name !== name) wrong.push(`${name} is not on the disk`)
      if (heard.has(name)) wrong.push(`${name} is told again as if it were another`)
      await slowly()
      const answer = one(['heard', 'interrupted', 'not-told'] as const)
      if (answer !== 'not-told') heard.add(name)
      return answer
    },
    close: async () => one([true, false]),
    changed: () => undefined,
  })
  const locks = new AppLocks({
    account: { lock: (name, owed) => writes(locksOnDisk, name, owed) },
    timers,
    tenure: 't',
    cut: run => ({ scopes: ['s', 'u'], over: cuts(run) }),
    tell: async (scope, run, name) => {
      if (types.has(run)) wrong.push(`${name} before the last key`)
      if (!locksOnDisk.has(name)) wrong.push(`${name} told to ${scope} is not on the disk`)
      await slowly()
      return one([true, false])
    },
    changed: () => undefined,
  })
  const answers: Promise<unknown>[] = []
  const takes = async (window: string) => {
    const taken = sides.take(window, null)
    const mine = sides.of(window)
    await taken
    if (sides.of(window) !== mine) return
    if (sidesOnDisk.get(window)?.hold.holder !== 'person')
      wrong.push(`${window} is said to be with the person, and is not`)
  }
  for (let steps = 14; steps > 0; steps -= 1) {
    const [window, run] = [one(WINDOWS), one(RUNS)]
    const act = one([
      () => takes(window),
      () => sides.giveBack(window, 'done'),
      () => sides.lock(window),
      () => sides.unlock(window),
      async () => sides.closed(window),
      () => locks.lock(run),
      () => locks.unlock(run),
      async () => {
        passes()
      },
    ])
    answers.push(act())
    if (below(2) === 0) await slowly()
  }
  isWell = true
  for (let rounds = 0; rounds < 40; rounds += 1) {
    passes()
    for (let turns = 0; turns < 12; turns += 1) await new Promise(setImmediate)
  }
  await Promise.all(answers)
  const kept = [...sidesOnDisk.keys()].sort()
  const standing = [...sides.standing].sort()
  if (JSON.stringify(kept) !== JSON.stringify(standing))
    wrong.push(`the disk has ${String(kept)} where ${String(standing)} stand`)
  for (const [window, { hold }] of sides.windows) {
    const row = sidesOnDisk.get(window)?.hold
    if (row !== undefined && JSON.stringify(row) !== JSON.stringify(hold))
      wrong.push(`${window} is another on the disk`)
  }
  const onDisk = [...locksOnDisk.keys()].map(name => name.split('|')[1]).sort()
  if (JSON.stringify(onDisk) !== JSON.stringify([...locks.runs].sort()))
    wrong.push(`the disk locks ${String(onDisk)}, and ${String(locks.runs)} are locked`)
  sides.end()
  locks.end()
  return wrong
}

const [FROM = 1, HOW_MANY = 150] = (process.env['MANY'] ?? '')
  .split(' ')
  .filter(Boolean)
  .map(Number)
it('tells only what the disk has, and the disk ends as it is, whatever comes first', async () => {
  const wrong: string[] = []
  for (let seed = FROM; seed < FROM + HOW_MANY; seed += 1)
    for (const line of await live(seed)) wrong.push(`${String(seed)}: ${line}`)
  expect(wrong).toEqual([])
})
