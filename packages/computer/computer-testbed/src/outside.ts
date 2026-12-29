import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const OUT = join(import.meta.dirname, '..', 'out')
export const OUTSIDE = join(OUT, 'outside')
export const DISPLAYS = join(OUT, 'displays')
export const LOAD = join(OUT, 'load')
export const EDGES = join(OUT, 'edges')
/** What programs take now: megabytes, and seconds of the processor since each began; null for one that is gone. */
export const loadOf = (...pids: readonly number[]) =>
  JSON.parse(execFileSync(LOAD, pids.map(String), { encoding: 'utf8' })) as readonly (Readonly<{
    memory: number
    seconds: number
  }> | null)[]
/** Where the trial helper looks for applications beside those of the system, and what lets it add a screen. */
export const TRIAL_APPS = '/tmp/omne-trial-apps'
export const SCREEN_ALLOWED = '/tmp/omne-own-screen-allowed'
/** These add the screen of the agents: they run only when somebody said that they may, and end when the person is back. */
export const MAY_ADD_A_SCREEN =
  process.env['OMNE_OWN_SCREEN'] === '1' && existsSync(SCREEN_ALLOWED) && existsSync(OUTSIDE)

type Shown = Readonly<{
  name: string
  ms: number
  bare: number
  longest: number
  places: readonly string[]
}>
export type Exposure = Readonly<{
  isBack: boolean
  /** By the clock that every program of the trials tells by. */
  began: number
  seconds: number
  shown: readonly Shown[]
  /** Where the person was when it began, and who was in front after that, with the time each came. */
  home: string
  went: readonly string[]
  msInFront: Readonly<Record<string, number>>
  theirWindows: number
  windowsMoved: number
  moves: readonly string[]
  awayMs: number
  raised: readonly string[]
  displaysMoved: readonly string[]
  copies: number
}>

/** Looks on from outside until `ends`, or until the person is back: then `whenBack` is told at once. */
export function lookOn(whenBack: () => unknown, { typist = false } = {}) {
  const looks = spawn(OUTSIDE, typist ? ['typist'] : [], { stdio: ['ignore', 'pipe', 'inherit'] })
  let told = ''
  let isBack = false
  let isReady = (): void => undefined
  const ready = new Promise<void>(done => (isReady = done))
  looks.stdout.on('data', chunk => {
    told += String(chunk)
    if (told.includes('\n')) isReady()
  })
  const over = new Promise<void>(done => looks.once('exit', () => done()))
  void over.then(() => {
    isBack = true
    return whenBack()
  })
  void over.then(isReady)
  return {
    ready,
    isBack: () => isBack,
    async ends(): Promise<Exposure> {
      if (!isBack) looks.kill('SIGTERM')
      await over
      return JSON.parse(told.slice(told.indexOf('\n') + 1)) as Exposure
    },
  }
}

/** What an application of the trials was told since `forget`. */
export const trialLog = (name: 'boxes' | 'canvas' | 'surface' | 'shell' | `desk${string}`) => {
  const file = join(TRIAL_APPS, `${name}.log`)
  return {
    forget: () => {
      mkdirSync(TRIAL_APPS, { recursive: true })
      rmSync(file, { force: true })
    },
    lines: (): readonly string[] =>
      existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [],
  }
}
