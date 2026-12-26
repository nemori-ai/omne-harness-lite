import type { ActStep, Allowed } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { Desktop } from '../src/index.ts'
import {
  appFacts,
  memoryAccount,
  quickTimers,
  scriptedDesktop,
  scriptedEyes,
  scriptedGuard,
  scriptedHands,
  seen,
  type ScriptedApp,
} from '../src/testing.ts'

/** The same numbers for the same seed, so that a run that fails can be run again. */
function chance(seed: number) {
  let state = seed + 1
  const next = () => {
    state = (Math.imul(state, 48271) >>> 0) % 2147483647
    return state / 2147483647
  }
  return {
    below: (most: number) => Math.floor(next() * most),
    one: <T>(all: readonly T[]): T => all[Math.floor(next() * all.length)]!,
    happens: (often: number) => next() < often,
  }
}
const app = (name: string): ScriptedApp => ({
  facts: appFacts(name),
  run: `${name}#1`,
  windows: [1, 2].map(at => ({
    id: `${name}${at}`,
    title: `${name} ${at}`,
    elements: [seen('f', 'text field', 'Field', ''), seen('b', 'button', 'Go')],
  })),
})
const SCOPES = ['s', 't', 'u']
const LIMIT = 4000
/** For a longer run by hand: where it begins, and how many. */
const [FROM = 1, RUNS = 400] = (process.env['MANY'] ?? '').split(' ').filter(Boolean).map(Number)

/** Sessions that come and go over two applications, with a person, a helper that falls, and a stop from the menu bar. */
async function live(seed: number) {
  const { below, one, happens } = chance(seed)
  const paper = scriptedDesktop([app('A'), app('B')])
  const [hands, guard, account] = [scriptedHands(paper), scriptedGuard(), memoryAccount()]
  const wrong: string[] = []
  const at = new Map<string, string>()
  let [stopped, typed, locks, acts] = [false, 0, 0, 0]
  /** What was asked for before its session was stopped or let go of, and that was answered: none of it may come any more. */
  const [asked, dead] = [new Set<string>(), new Set<string>()]
  const ends = async (scope: string, ending: Promise<unknown>) => {
    const before = [...asked].filter(each => each.startsWith(scope))
    if ((await ending) !== false) for (const each of before) dead.add(each)
  }
  const eyes = scriptedEyes(paper)
  const slowly = async () => {
    for (let turns = below(5); turns > 0; turns -= 1) await new Promise(setImmediate)
  }
  const desktop = new Desktop({
    eyes: { ...eyes, apps: () => slowly().then(eyes.apps) },
    hands: {
      ...hands,
      async act(order) {
        const run = order.window.startsWith('A') ? 'A#1' : 'B#1'
        const { step } = order
        const who = step.do === 'type' ? step.text : at.get(order.batch)
        if (at.has(run)) wrong.push(`two batches at once in ${run}`)
        if (stopped) wrong.push('a step after the stop')
        const owner = account.windows[`${run}|n${order.window}`]
        if (dead.has(who ?? '')) wrong.push(`${String(who)} types after its end`)
        if (who !== undefined && owner !== who[0]) wrong.push(`${who} acts in a window of ${owner}`)
        if (who !== undefined) at.set(order.batch, who)
        at.set(run, order.batch)
        typed += 1
        for (let turns = below(4); turns > 0; turns -= 1) await new Promise(setImmediate)
        at.delete(run)
        return hands.act(order)
      },
    },
    guard,
    account,
    tell: async () => (happens(0.7) ? 'heard' : 'not-told'),
    close: async () => happens(0.7),
    timers: quickTimers(),
    owner: async () => 'mine',
    given: [],
    tenant: { changes: async () => [], denied: async () => [] },
    now: () => '',
    mark: 'm',
  })
  hands.next = () => {
    if (happens(0.05)) return { kind: 'refused', why: 'person-using' }
    if (happens(0.05)) return { kind: 'broken-off', why: 'person-using' }
    if (happens(0.05)) return 'late'
    return undefined as never
  }
  const refs = new Map<string, readonly string[]>()
  const windowsOf = async (scope: string, name: string) => {
    const allowed: Allowed = { app: name, class: 'ordinary', site: null }
    const listed = await desktop.open('mine', scope, { allowed, window: null })
    if (listed.kind === 'refused' && listed.refusal.why === 'many-windows')
      refs.set(
        `${scope}${name}`,
        listed.refusal.windows.map(({ window }) => window),
      )
    return refs.get(`${scope}${name}`) ?? []
  }
  const works = async () => {
    const [scope, name] = [one(SCOPES), one(['A', 'B'])]
    const window = one(await windowsOf(scope, name))
    if (window === undefined) return
    const allowed: Allowed = { app: name, class: 'ordinary', site: null }
    await desktop.open('mine', scope, { allowed, window })
    const text = `${scope}${String((acts += 1))}`
    const fill: ActStep = {
      do: 'fill',
      on: `${window}:f`,
      text,
      where: 'all',
      finish: 'leave',
    }
    const steps = Array.from({ length: 1 + below(3) }, () => fill)
    asked.add(text)
    await desktop.act('mine', scope, { allowed, window, steps, look: false })
  }
  const press = async () => {
    if (stopped) {
      stopped = false
      guard.lift()
    } else {
      stopped = true
      guard.press(`l${String((locks += 1))}`)
    }
  }
  const events: readonly (readonly [number, () => Promise<unknown>])[] = [
    [0.7, works],
    [0.78, () => desktop.done('mine', one(SCOPES), null)],
    [
      0.86,
      () => {
        const scope = one(SCOPES)
        return ends(scope, desktop.release(scope))
      },
    ],
    [
      0.92,
      () => {
        const scope = one(SCOPES)
        return ends(scope, desktop.stop('mine', scope))
      },
    ],
    [0.96, press],
    [
      1,
      async () => {
        guard.lose()
        guard.come()
      },
    ],
  ]
  const all: Promise<unknown>[] = []
  let settled = 0
  for (let turn = 0; turn < 60; turn += 1) {
    const which = below(1000) / 1000
    all.push(
      events
        .find(([most]) => which < most)![1]()
        .finally(() => (settled += 1)),
    )
    for (let turns = below(6); turns > 0; turns -= 1) await new Promise(setImmediate)
  }
  if (stopped) await press()
  for (let turn = 0; turn < LIMIT && settled < all.length; turn += 1)
    await new Promise(setImmediate)
  const hanging = all.length - settled
  const left = await Promise.all(SCOPES.map(scope => desktop.release(scope)))
  desktop.end()
  return { wrong: [...new Set(wrong)], hanging, left, windows: account.windows, typed }
}

describe('many sessions at once', () => {
  it(
    'never type into each other, never after a stop, and leave nothing behind',
    { timeout: 60_000 },
    async () => {
      let typed = 0
      for (let seed = FROM; seed < FROM + RUNS; seed += 1) {
        const { typed: count, ...end } = await live(seed)
        typed += count
        expect({ seed, ...end }).toEqual({
          seed,
          wrong: [],
          hanging: 0,
          left: [true, true, true],
          windows: {},
        })
      }
      expect(typed).toBeGreaterThan(RUNS * 8)
    },
  )
})
