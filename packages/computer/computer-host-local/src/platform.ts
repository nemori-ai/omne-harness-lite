import { existsSync } from 'node:fs'
import { release } from 'node:os'
import type { DesktopEyes } from '@omne-harness/computer'
import type { HostPrerequisite } from '@omne-harness/execution-environment-contract'
import { helperEyes } from './eyes.ts'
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

export function openDesktopEyes(
  { app, log }: Readonly<{ app: string; log?: (line: string) => void }>,
  machine: Machine = HERE,
): Readonly<{ eyes: DesktopEyes; close: () => Promise<void> }> {
  if (!supported(machine)) return { eyes: noEyes as DesktopEyes, close: async () => undefined }
  const helper = new Helper({ launch: launchBySystem(app), ...(log === undefined ? {} : { log }) })
  return { eyes: helperEyes(helper), close: () => helper.close() }
}

export const desktopPrerequisites = async (
  app: string,
  machine: Machine = HERE,
): Promise<HostPrerequisite> =>
  supported(machine) && existsSync(app) ? 'satisfied' : 'unsatisfied'
