import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import type { Allowed } from '@omne-harness/computer-contract'

export const pidsOf = (name: string): readonly number[] => {
  try {
    const told = execFileSync('/usr/bin/pgrep', ['-x', name], { encoding: 'utf8' })
    return told.trim().split('\n').map(Number)
  } catch {
    return []
  }
}
const KEYS: Readonly<Record<string, string>> = {
  TextEdit: 'com.apple.TextEdit',
  Calculator: 'com.apple.calculator',
  Dictionary: 'com.apple.Dictionary',
  Chess: 'com.apple.Chess',
  Grapher: 'com.apple.grapher',
  'Font Book': 'com.apple.FontBook',
  'System Information': 'com.apple.SystemProfiler',
}
/** What an application is asked for by. The trials call one by the name of its program; the name that a person reads
 * depends on the language of the machine. */
export const keyOf = (name: string): string => KEYS[name] ?? name
const started: string[] = []
/** Only what a test started is ended; with one of the person open there is nothing to try. */
export const mayTry = (name: string): boolean => {
  if (pidsOf(name).length > 0) return false
  started.push(name)
  return true
}
/** Asked to, as a person quits it: one that is killed opens again what it had open, the next time the person starts it. */
const QUITS = `ObjC.import('AppKit')
function run(pids) {
  const all = pids.map(pid => $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(pid)))
  for (const one of all) if (!one.isNil()) one.terminate
  for (let left = 30; left > 0 && all.some(one => !one.isNil() && !one.terminated); left -= 1)
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.1))
}`
export const endStarted = (): void => {
  const names = started.splice(0)
  const pids = names.flatMap(pidsOf).map(String)
  if (pids.length > 0)
    execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', QUITS, ...pids])
  for (const pid of names.flatMap(pidsOf)) process.kill(pid, 'SIGTERM')
}

const requireOfStage = createRequire(import.meta.resolve('@omne-harness/computer-testbed/stage'))
/** The engine that shows the pages of the trials. By its place: others of its name may be at work here.
 * Asked for by a trial that runs: naming it downloads it where it is missing, and two files at once would break it. */
export const electron = (): string => requireOfStage('electron') as string
export const PAGES: Allowed = {
  get app() {
    return `com.github.Electron@${resolve(realpathSync(electron()), '../../..')}`
  },
  class: 'sensitive',
  site: null,
}
