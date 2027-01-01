// What the trials on the screen of the agents have in common: a desktop, somebody who looks on from outside, and agents.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { release, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ActStep } from '@omne-harness/computer-contract'
import { lookOn, type Exposure } from '@omne-harness/computer-testbed/outside'
import { expect } from 'vitest'
import { endStarted, keyOf, mayTry } from './real-apps.ts'
import { realDesktop } from './real-desktop.ts'
import { trialProgram } from './trial-program.ts'

type Real = ReturnType<typeof realDesktop>['desktop']
type Given<T> = Extract<T, { kind: 'given' }> extends { value: infer V } ? V : never
/** What was answered, or a failure that says what was refused. */
export function given<T extends { kind: string }>(answer: T): Given<T> {
  if (answer.kind !== 'given') throw new Error(JSON.stringify(answer))
  return (answer as unknown as { value: Given<T> }).value
}
const has = (file: string, text: string) => existsSync(file) && readFileSync(file, 'utf8') === text
/** Whether a file comes to hold a text within some seconds. */
/** Whether it comes to be so within a time that is also enough for a slow machine. */
export async function comesTo(isSo: () => boolean | Promise<boolean>): Promise<boolean> {
  return expect
    .poll(isSo, { timeout: 3_000 })
    .toBe(true)
    .then(
      () => true,
      () => false,
    )
}

export const comesToHold = (file: string, text: string): Promise<boolean> =>
  comesTo(() => has(file, text))

/** Asked again while the window is on its way from one screen to the next, which takes a moment. */
async function there<T extends { kind: string }>(ask: () => Promise<T>): Promise<Given<T>> {
  for (let left = 20; ; left -= 1) {
    const answer = await ask()
    const { refusal } = answer as { refusal?: { why: string } }
    if (refusal?.why !== 'not-on-screen' || left === 0) return given(answer)
    await sleep(300)
  }
}

export async function agentIn(desktop: Real, scope: string, app: string, file?: string) {
  const known = given(await desktop.identify('mine', keyOf(app)))
  const allowed = { app: known.key, class: known.class, site: null }
  const opens = (window: string | null) =>
    desktop.open('mine', scope, { allowed, window, ...(file !== undefined && { file }) })
  const first = await opens(null)
  // Told of several, an agent names one: the largest here.
  const several =
    first.kind === 'refused' && first.refusal.why === 'many-windows' ? first.refusal.windows : []
  const [largest] = [...several].sort((a, b) => b.width * b.height - a.width * a.height)
  const opened = given(largest === undefined ? first : await opens(largest.window))
  const inWindow = (window: string) => {
    const at = { allowed, window }
    const read = async (what: 'text' | 'structure') =>
      (await there(() => desktop.read('mine', scope, { ...at, what, scope: null, cursor: null })))
        .content
    const ref = async (which: RegExp) => which.exec(await read('structure'))?.[1] ?? 'none'
    const act = async (...steps: ActStep[]) => {
      const done = await there(() => desktop.act('mine', scope, { ...at, steps, look: false }))
      return { steps: done.steps, windows: done.change?.windows ?? [] }
    }
    /** By its name, or by its names in several languages with bars between them. */
    const press = async (name: string) => {
      const on = await ref(new RegExp(`button "(?:${name})" .*?ref=(\\S+)`, 'u'))
      return act({ do: 'click', on, times: 1, held: [] })
    }
    return { window, allowed, read, ref, act, press }
  }
  return { ...inWindow(opened.window.window), opened, inWindow }
}

/** What its keys are called, one way up to macOS 14 and another from 15 on, in the languages these were tried in. */
export const CALCULATOR = {
  clear: 'All Clear|Clear|clear|all clear|全部清除|清除',
  add: 'Add|加|\\+',
  times: 'Multiply|乘|×',
  equals: 'Equals|等于|=',
} as const
/** macOS 15 and 26 end whatever they carry for anybody but the person, and bring no window up for what opens beside it; macOS
 * 27 does both. */
const isNewer = Number.parseInt(release(), 10) >= 27
/** Since macOS 26, which Darwin counts as 25, the title of a window is higher. */
export const HAS_HIGH_TITLES = Number.parseInt(release(), 10) >= 25
export const CARRIES_FOR_AGENTS = isNewer
export const RAISES_WHAT_OPENS = isNewer
/** Which lines tell that a window of an application came over the one that was put over it on purpose. What else lies beneath
 * its windows is whatever the person has open there. */
export const overEdges = (name: string) => (line: string) =>
  line.startsWith(`${name} `) && line.includes(' over edges ')
/** What comes of dragging a thing that the system carries. */
export const ONLY_BY_HAND = 'refused: only-by-hand'

type Spot = readonly [number, number]
/** One that is asked for finds what moved meanwhile. */
type Place = Spot | (() => Spot)
type Own = Awaited<ReturnType<typeof agentIn>>
/** Steps that name places, in points of the window; one that has a log tells there where its parts are. */
export async function pointing(
  desktop: Real,
  own: Own,
  scope: string,
  log?: Readonly<{ lines: () => readonly string[] }>,
) {
  await sleep(900)
  const { allowed, window } = own
  const shot = async () =>
    given(await desktop.shot('mine', scope, { allowed, window, scope: null, longSide: 1_400 }))
      .image
  const dense = (await shot()).width / own.opened.window.width
  const at = (place: Place): Spot => {
    const [x, y] = typeof place === 'function' ? place() : place
    return [x * dense, y * dense]
  }
  // Told again whenever they move, as a page does that is made small for a moment.
  const part = (name: string, across = 0): Spot => {
    const line = log?.lines().findLast(each => each.startsWith('{')) ?? '{}'
    const [x, y] = (JSON.parse(line) as Record<string, Spot>)[name]!
    return [x + across, y]
  }
  const first = async (step: () => ActStep) => {
    let seen = ''
    for (let left = 6; ; left -= 1) {
      const now = step()
      const said = (await own.act(now)).steps[0]!
      // Not known to have come to anything, it is looked at before anything else is done. Or it never came to it, as when the
      // displays change just then: it is to be done still, once that was looked at as well.
      if ((said.end === 'unknown' || said.end === 'not-done') && left > 0) {
        if (said.end === 'not-done') await sleep(500)
        await own.read('text')
        await shot()
        continue
      }
      if (said.end !== 'refused') return said.end
      // Told that the window is of another size by now, an agent looks again; that somebody has it, it comes after a while.
      if (said.why === 'stale' && left > 0) {
        const { width, height } = await shot()
        seen = ` ${JSON.stringify(now)} in ${String(width)}x${String(height)}`
      } else if (said.why === 'one-at-a-time' && left > 0) await sleep(2_000)
      else return `refused: ${said.why}${seen}`
    }
  }
  return {
    shot,
    part,
    hover: (place: Place) => first(() => ({ do: 'hover', on: at(place) })),
    click: (place: Place) => first(() => ({ do: 'click', on: at(place), times: 1, held: [] })),
    drag: (from: Place, to: Place) => first(() => ({ do: 'drag', from: at(from), to: at(to) })),
  }
}

/** Somebody who writes on in a window of their own, as `typist.swift` tells of it. `lost`: letters that did not come there. */
export type Typed = Readonly<{
  typed: number
  lost: number
  wrong: string
  left: number
  copied: number
  stuck: Readonly<Record<string, number>>
  why: string
  /** How many they went to. */
  desktops: number
  /** The longest it took from asking for the other desktop until their window stood there and had the keyboard. */
  slowestTurnMs: number
  /** The longest that a letter was not there yet, once they had stopped writing. */
  latestKeyMs: number
  /** The pages while which the machine itself stood still for more than a tenth of a second, and for how many milliseconds. */
  stills: readonly number[]
  /** Of what was typed, by an input method and in another application of theirs. */
  chosen: number
  elsewhere: number
  /** Of what else on this machine took the front meanwhile, how often: what was being written then is not counted. */
  others: Readonly<Record<string, number>>
}>
const asks = (...args: string[]) =>
  execFileSync('/usr/bin/lsappinfo', args, { encoding: 'utf8' }).trim()
/** macOS 14 leaves out a part of the name that it then asks for itself. */
const inFront = () => asks('info', '-only', 'name', asks('front').replace(/-(?!0x)/u, '-0x'))
/** Opened by the person, it comes to the front as it starts, however long that takes, and they go elsewhere then. */
export async function openedAndLeft(name: string, app: string) {
  execFileSync('/usr/bin/open', ['-g', app])
  await expect.poll(inFront, { timeout: 20_000 }).toContain(name)
  execFileSync('/usr/bin/open', ['-a', 'Finder'])
  await expect.poll(inFront, { timeout: 5_000 }).toContain('Finder')
}
/** A person is always at something. Where all was closed nobody is in front, and whatever is opened comes there. */
async function isAtSomething() {
  if (!inFront().includes('loginwindow')) return
  execFileSync('/usr/bin/open', ['-a', 'Finder'])
  await sleep(1_000)
}

/** `clicks`: a program presses the mouse as a person would, and that is nobody come back.
 * Runs trials beside each other; each comes to a value, or to what went wrong in it. */
export async function trials(
  apps: readonly string[],
  work: (at: {
    desktop: Real
    helper: ReturnType<typeof realDesktop>['helper']
    agent: (scope: string, app: string, file?: string) => ReturnType<typeof agentIn>
    noted: (name: string, trial: () => Promise<unknown>) => Promise<void>
    isBack: () => boolean
  }) => Promise<void>,
  {
    typist = false,
    clicks = false,
    isFull = false,
    isBusy = false,
    isSlow = false,
    shiftMs = 110,
  } = {},
): Promise<{
  came: Record<string, unknown>
  seen: Exposure
  person: Typed | undefined
  waysOff: readonly unknown[]
}> {
  expect(apps.map(mayTry), 'none of them is open').toEqual(apps.map(() => true))
  const box = join(realpathSync(mkdtempSync(join(tmpdir(), 'own-'))), 'stopped.json')
  const { helper, desktop } = realDesktop(box)
  if (!typist) await isAtSomething()
  // They were there before anything of the agents is.
  const program = typist ? trialProgram('typist.swift') : undefined
  const typed = await program?.begins([
    ...apps,
    `shift:${String(shiftMs)}`,
    ...(isFull ? ['full'] : []),
    ...(isBusy ? ['busy'] : []),
    ...(isSlow ? ['slow'] : []),
  ])
  const outside = lookOn(() => helper.close(), { typist: typist || clicks })
  await outside.ready
  const came: Record<string, unknown> = {}
  const scopes = new Set<string>()
  let seen: Exposure
  let person: Typed | undefined
  let waysOff: readonly unknown[] = []
  try {
    await work({
      desktop,
      helper,
      isBack: outside.isBack,
      agent: (scope, app, file) => {
        scopes.add(scope)
        return agentIn(desktop, scope, app, file)
      },
      noted: async (name, trial) => {
        came[name] = await trial().catch(String)
      },
    })
    // What the helper itself says that it did to the person, and does no more.
    waysOff = given(await desktop.waysOff('mine'))
    for (const scope of scopes) await desktop.done('mine', scope, null)
    await sleep(1_500)
  } finally {
    endStarted()
    await sleep(500)
    await helper.close()
    const all = await outside.ends()
    const said = await typed?.()
    if (said !== undefined) person = JSON.parse(said) as Typed
    program?.ends()
    // Others may start something on this machine meanwhile, and the stop in the menu bar is there for the person to see.
    const isOurs = (name: string) => apps.includes(name)
    const shown = all.shown.filter(({ name }) => isOurs(name))
    const msInFront = Object.fromEntries(
      Object.entries(all.msInFront).filter(([name]) => isOurs(name)),
    )
    seen = { ...all, shown, msInFront }
    process.stdout.write(`${JSON.stringify({ came, seen, person, waysOff }, null, 1)}\n`)
  }
  expect(seen.isBack, 'the person came back: to be run again').toBe(false)
  expect(seen.theirWindows, 'some window of the person is open').toBeGreaterThan(0)
  return { came, seen, person, waysOff }
}
/** Nothing of it was before the person, and nothing of theirs was moved. */
export const UNSEEN = { shown: [], windowsMoved: 0, displaysMoved: [] }
/** An application may take the front for itself, and is out of it again before a person could tell. */
export const longestInFront = ({ msInFront }: Exposure): number =>
  Math.max(0, ...Object.values(msInFront))
export const A_MOMENT_MS = 100
