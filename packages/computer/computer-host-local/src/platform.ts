import { existsSync } from 'node:fs'
import { homedir, release } from 'node:os'
import { join } from 'node:path'
import type { DesktopEyes, DesktopGuard, DesktopHands } from '@omne-harness/computer'
import type { HostPrerequisite } from '@omne-harness/execution-environment-contract'
import { helperEyes } from './eyes.ts'
import { helperGuard } from './guard.ts'
import { helperHands } from './hands.ts'
import { Helper, launchBySystem } from './helper.ts'

/** The first Darwin of macOS 14, the oldest system the helper runs on. */
const OLDEST_DARWIN = 23

export type Machine = Readonly<{ platform: NodeJS.Platform; release: string }>
const HERE: Machine = { platform: process.platform, release: release() }

const supported = ({ platform, release: version }: Machine): boolean =>
  platform === 'darwin' && Number.parseInt(version, 10) >= OLDEST_DARWIN

/** Eyes for a system nobody wrote any for: they say so, and nothing else is asked of them after that. */
const noEyes: Pick<DesktopEyes, 'readiness'> = {
  readiness: async () => ({ kind: 'away', because: 'unsupported' }),
}

const noHands: DesktopHands = {
  act: async () => ({ kind: 'refused', why: 'withheld' }),
  halt: async () => undefined,
}

const nothing = async () => undefined
const noGuard: DesktopGuard = {
  listen: () => undefined,
  boxed: async () => false,
  start: nothing,
  mark: nothing,
  unbox: nothing,
  clear: nothing,
  shows: () => undefined,
}

/** One for the machine, like the lock of the helper: whoever starts it next finds what the person stopped. */
const boxIn = (home: string) => join(home, 'Library/Application Support/omne-computer/stopped.json')

export type OpenDesktop = Readonly<{
  eyes: DesktopEyes
  hands: DesktopHands
  guard: DesktopGuard
  close: () => Promise<void>
}>
export function openDesktop(
  {
    app,
    box = boxIn(homedir()),
    log,
  }: Readonly<{ app: string; box?: string; log?: (line: string) => void }>,
  machine: Machine = HERE,
): OpenDesktop {
  if (!supported(machine))
    return { eyes: noEyes as DesktopEyes, hands: noHands, guard: noGuard, close: nothing }
  const launch = launchBySystem(app, box)
  const helper = new Helper({ launch, ...(log === undefined ? {} : { log }) })
  return {
    eyes: helperEyes(helper),
    hands: helperHands(helper),
    guard: helperGuard(helper, box),
    close: () => helper.close(),
  }
}

export const desktopPrerequisites = async (
  app: string,
  machine: Machine = HERE,
): Promise<HostPrerequisite> =>
  supported(machine) && existsSync(app) ? 'satisfied' : 'unsatisfied'
