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
export const endStarted = (): void => {
  for (const pid of started.splice(0).flatMap(pidsOf)) process.kill(pid, 'SIGTERM')
}

/** The engine that shows the pages of the trials. By its place: others of its name may be at work here. */
export const electron = createRequire(import.meta.resolve('@omne-harness/computer-testbed/stage'))(
  'electron',
) as string
export const PAGES: Allowed = {
  app: `com.github.Electron@${resolve(realpathSync(electron), '../../..')}`,
  class: 'sensitive',
  site: null,
}
