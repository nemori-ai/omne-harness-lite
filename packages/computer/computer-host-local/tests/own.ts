// What the trials on the screen of the agents have in common: a desktop, somebody who looks on from outside, and agents.
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ActStep } from '@omne-harness/computer-contract'
import { lookOn, type Exposure } from '@omne-harness/computer-testbed/outside'
import { expect } from 'vitest'
import { endStarted, keyOf, mayTry } from './real-apps.ts'
import { realDesktop } from './real-desktop.ts'

type Real = ReturnType<typeof realDesktop>['desktop']
type Given<T> = Extract<T, { kind: 'given' }> extends { value: infer V } ? V : never
/** What was answered, or a failure that says what was refused. */
export function given<T extends { kind: string }>(answer: T): Given<T> {
  if (answer.kind !== 'given') throw new Error(JSON.stringify(answer))
  return (answer as unknown as { value: Given<T> }).value
}
const has = (file: string, text: string) => existsSync(file) && readFileSync(file, 'utf8') === text
/** Whether a file comes to hold a text within some seconds. */
export async function comesToHold(file: string, text: string): Promise<boolean> {
  return expect
    .poll(() => has(file, text), { timeout: 3_000 })
    .toBe(true)
    .then(
      () => true,
      () => false,
    )
}

export async function agentIn(desktop: Real, scope: string, app: string, file?: string) {
  const known = given(await desktop.identify('mine', keyOf(app)))
  const allowed = { app: known.key, class: known.class, site: null }
  const asked = { allowed, window: null, ...(file !== undefined && { file }) }
  const opened = given(await desktop.open('mine', scope, asked))
  const inWindow = (window: string) => {
    const at = { allowed, window }
    const read = async (what: 'text' | 'structure') =>
      given(await desktop.read('mine', scope, { ...at, what, scope: null, cursor: null })).content
    const ref = async (which: RegExp) => which.exec(await read('structure'))?.[1] ?? 'none'
    const act = async (...steps: ActStep[]) => {
      const done = given(await desktop.act('mine', scope, { ...at, steps, look: false }))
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

/** Runs trials beside each other; each comes to a value, or to what went wrong in it. */
export async function trials(
  apps: readonly string[],
  work: (at: {
    desktop: Real
    agent: (scope: string, app: string, file?: string) => ReturnType<typeof agentIn>
    noted: (name: string, trial: () => Promise<unknown>) => Promise<void>
    isBack: () => boolean
  }) => Promise<void>,
): Promise<{ came: Record<string, unknown>; seen: Exposure }> {
  expect(apps.map(mayTry), 'none of them is open').toEqual(apps.map(() => true))
  const box = join(realpathSync(mkdtempSync(join(tmpdir(), 'own-'))), 'stopped.json')
  const { helper, desktop } = realDesktop(box)
  const outside = lookOn(() => helper.close())
  const came: Record<string, unknown> = {}
  const scopes = new Set<string>()
  let seen: Exposure
  try {
    await work({
      desktop,
      isBack: outside.isBack,
      agent: (scope, app, file) => {
        scopes.add(scope)
        return agentIn(desktop, scope, app, file)
      },
      noted: async (name, trial) => {
        came[name] = await trial().catch(String)
      },
    })
    for (const scope of scopes) await desktop.done('mine', scope, null)
    await sleep(1_500)
  } finally {
    endStarted()
    await sleep(500)
    await helper.close()
    const all = await outside.ends()
    // The stop in the menu bar is there for the person to see.
    const shown = all.shown.filter(({ name }) => name !== 'OMNE Trial Helper')
    seen = { ...all, shown }
    process.stdout.write(`${JSON.stringify({ came, seen }, null, 1)}\n`)
  }
  expect(seen.isBack, 'the person came back: to be run again').toBe(false)
  expect(seen.theirWindows, 'some window of the person is open').toBeGreaterThan(0)
  return { came, seen }
}
/** Nothing of it was before the person, and nothing of theirs was moved. */
export const UNSEEN = { shown: [], windowsMoved: 0, displaysMoved: false }
/** An application may take the front for itself, and is out of it again before a person could tell. */
export const longestInFront = ({ msInFront }: Exposure): number =>
  Math.max(0, ...Object.values(msInFront))
export const A_MOMENT_MS = 100
