// Agents side by side, each with a part of its own, while somebody writes on at the same machine: what came of each part, and
// what came to a window that none of its own agent did.
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ActStep } from '@omne-harness/computer-contract'
import { DESKS } from '@omne-harness/computer-testbed/apps'
import { trialLog } from '@omne-harness/computer-testbed/outside'
import { comesToHold, trials, type agentIn } from './own.ts'

export type Heard = Readonly<{ at: number; kind: string; window: string; what: string }>
type Own = Awaited<ReturnType<typeof agentIn>>
/** One of them: the only one that ever writes this letter. */
export type Part = Readonly<{
  name: string
  letter: string
  file: string
  own: Own
  /** What came of each step. Told that others are at it now and that nothing was done, an agent comes again after a while. */
  does: (...steps: ActStep[]) => Promise<readonly string[]>
  ref: (which: RegExp) => Promise<string>
  writes: (round: number) => Promise<boolean>
  /** Lets go of its windows, for whoever wants them next. */
  lets: () => Promise<unknown>
  /** Its call is broken off; or its whole session is gone, as with one that fell. */
  stops: () => Promise<unknown>
  falls: () => Promise<unknown>
  /** Another one comes to the same window after that. */
  follows: () => Promise<Own>
  /** Resolves once its window has heard this many of a kind. */
  hears: (kind: string, count?: number) => Promise<void>
  /** The person presses somewhere, as before they go to another application. */
  personPresses: () => Promise<unknown>
}>
export type Cell = Readonly<{
  came: Readonly<Record<string, unknown>>
  /** Keys that came to a window whose agent never sent them. */
  astray: readonly Heard[]
  heard: readonly Heard[]
  took: readonly number[]
  /** How often one was told to come again, by what it was told. */
  putOff: Readonly<Record<string, number>>
  /** Nobody where the cell has none. */
  person: Readonly<{ lost: number; copied: number; typed: number; wrong: string }>
  seen: Awaited<ReturnType<typeof trials>>['seen']
}>

const LETTERS = 'abcdefgh'
const CMD = String(1 << 20)
/** A return, an escape, and those an application is sent by the arrows. */
const PLAIN = new Set([10, 13, 27, ...Array.from({ length: 256 }, (_, at) => 0xf700 + at)])
/** Whether a key can have been sent to this window by its own agent. */
const isIts = (letter: string, what: string) => {
  const [held, key] = [what.slice(0, what.indexOf(':')), what.slice(what.indexOf(':') + 1)]
  if (held === CMD) return 'sazc'.includes(key)
  return key.toLowerCase() === letter || /^[0-9]$/u.test(key) || PLAIN.has(key.codePointAt(0)!)
}

const NOBODY = { lost: 0, copied: 0, typed: 0, wrong: '' }
const LATER = new Set(['busy', 'held', 'one-at-a-time'])
const LONGEST_MS = 60_000
const whyOf = (error: unknown): string => {
  try {
    return (JSON.parse((error as Error).message) as { refusal: { why: string } }).refusal.why
  } catch {
    return ''
  }
}

/** `application`: they are all at the same one, each in a window of its own there; `paper`: they all want the same file, and
 * `window`: they come to an application that has but one window, whose file only the first of them asked for. */
export type Shares = 'nothing' | 'application' | 'paper' | 'window'
export async function cell(
  agents: number,
  shares: Shares,
  work: (part: Part, nth: number) => Promise<unknown>,
  how: Readonly<{ typist?: boolean; isBusy?: boolean }> = {},
): Promise<Cell> {
  const desks = DESKS.slice(0, shares === 'nothing' ? agents : 1)
  const isOnePlace = shares === 'paper' || shares === 'window'
  const isUp = Promise.withResolvers<void>()
  const putOff: Record<string, number> = {}
  const again = async <T>(ask: () => Promise<T>, whyNot: (got: T) => string | undefined) => {
    for (const until = performance.now() + LONGEST_MS; ; await sleep(400)) {
      const [got, why] = await ask().then(
        value => [value, whyNot(value)] as const,
        error => {
          if (!LATER.has(whyOf(error))) throw error
          return [undefined, whyOf(error)] as const
        },
      )
      if (got !== undefined && (why === undefined || !LATER.has(why))) return got
      if (performance.now() > until) throw new Error(`never came to it: ${String(why)}`)
      putOff[why!] = (putOff[why!] ?? 0) + 1
    }
  }
  const logs = desks.map((_, at) => trialLog(`desk${String(at + 1)}`))
  for (const log of logs) log.forget()
  const place = realpathSync(mkdtempSync(join(tmpdir(), 'many-')))
  const took: number[] = []
  const names = Array.from({ length: agents }, (_, at) => `part-${LETTERS[at]!}`)
  const { came, seen, person } = await trials(
    desks.map(({ name }) => name),
    async ({ agent, desktop, helper, noted }) => {
      const begins = async (name: string, nth: number) => {
        const [letter, file] = [LETTERS[nth]!, join(place, `${isOnePlace ? 'shared' : name}.txt`)]
        if (!isOnePlace || nth === 0) writeFileSync(file, '')
        const isLater = shares === 'window' && nth > 0
        if (isLater) await isUp.promise
        const at = desks[shares === 'nothing' ? nth : 0]!.name
        const own = await again(
          () => agent(name, at, isLater ? undefined : file),
          () => undefined,
        )
        isUp.resolve()
        const does = async (...steps: ActStep[]) => {
          const done = await again(
            async () => {
              const from = performance.now()
              const answer = await own.act(...steps)
              took.push(performance.now() - from)
              return answer
            },
            ({ steps: [first] }) => (first?.end === 'refused' ? first.why : undefined),
          )
          return done.steps.map(step =>
            step.end === 'refused' ? `refused: ${step.why}` : step.end,
          )
        }
        const writes = async (round: number) => {
          const text = `${letter.repeat(12)}${String(round)}`
          const on = await own.ref(/text area "Page".*?ref=(\S+)/u)
          await does(
            { do: 'fill', on, text, where: 'all', finish: 'stay' },
            { do: 'press', key: letter, held: [] },
            { do: 'press', key: 's', held: ['cmd'] },
          )
          return comesToHold(file, `${text}${letter}`)
        }
        const lets = () => desktop.done('mine', name, null)
        const stops = () => desktop.stop('mine', name)
        const falls = () => desktop.release(name)
        const follows = () =>
          again(
            () => agent(`${name}-after`, at, file),
            () => undefined,
          )
        const hears = async (kind: string, count = 1) => {
          const log = logs[shares === 'nothing' ? nth : 0]!
          for (const until = performance.now() + 30_000; ; await sleep(5)) {
            const all = log.lines().map(line => JSON.parse(line) as Heard)
            if (all.filter(one => one.kind === kind && one.window === name).length >= count) return
            if (performance.now() > until) throw new Error(`its window never heard ${kind}`)
          }
        }
        const personPresses = () => helper.ask('person', {}, 1_000)
        const goes = { lets, stops, falls, follows, hears, personPresses }
        return { name, letter, file, own, does, ref: own.ref, writes, ...goes }
      }
      await Promise.all(
        names.map((name, nth) => noted(name, async () => work(await begins(name, nth), nth))),
      )
    },
    { typist: true, ...how },
  )
  const heard = logs
    .flatMap(log => log.lines().map(line => JSON.parse(line) as Heard))
    .toSorted((one, other) => one.at - other.at)
  const astray = heard.filter(
    ({ kind, window, what }) =>
      kind === 'key' &&
      ![...(isOnePlace ? LETTERS : window.slice(-1))].some(one => isIts(one, what)),
  )
  return { came, astray, heard, took, putOff, person: person ?? NOBODY, seen }
}
/** The middle one, and the one that nine of ten are not slower than. */
export const paceOf = (took: readonly number[]) => {
  const all = took.toSorted((one, other) => one - other)
  const at = (share: number) => Math.round(all[Math.floor((all.length - 1) * share)] ?? 0)
  return { steps: all.length, middle: at(0.5), slow: at(0.9) }
}
