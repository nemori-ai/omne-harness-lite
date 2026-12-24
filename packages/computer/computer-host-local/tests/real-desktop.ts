import { join } from 'node:path'
import { Desktop, systemTimers } from '@omne-harness/computer'
import type { Allowed } from '@omne-harness/computer-contract'
import { memoryAccount, scriptedGuard } from '@omne-harness/computer/testing'
import { SUBJECT } from '@omne-harness/computer-testbed/apps'
import { Helper, helperEyes, helperHands, launchBySystem } from '../src/index.ts'

const TRIAL = join(import.meta.dirname, '../../computer-helper/dist/trial/OMNE Trial Helper.app')
export const APP: Allowed = { app: SUBJECT.name, class: 'ordinary', site: null }

/** The desktop of this machine by the native helper, for the windows of the testbed. */
export function realDesktop() {
  const helper = new Helper({ launch: launchBySystem(TRIAL) })
  const desktop = new Desktop({
    eyes: helperEyes(helper),
    hands: helperHands(helper),
    guard: scriptedGuard(),
    account: memoryAccount(),
    tell: async () => true,
    timers: systemTimers,
    owner: async () => 'mine',
    given: [],
    tenant: { changes: async () => [], denied: async () => [] },
    now: () => '',
    mark: 'm',
  })
  const textOf = async (scope: string, window: string, what: 'text' | 'structure') => {
    const all = await desktop.read('mine', scope, {
      allowed: APP,
      window,
      what,
      scope: null,
      cursor: null,
    })
    if (all.kind === 'refused') throw new Error(JSON.stringify(all.refusal))
    return all.value.content
  }
  /** The reference of the first element of a role in a window. */
  const refOf = async (scope: string, window: string, role: string) =>
    new RegExp(`${role} .*?ref=(\\S+)`, 'u').exec(await textOf(scope, window, 'structure'))![1]!
  return { helper, desktop, textOf, refOf }
}
