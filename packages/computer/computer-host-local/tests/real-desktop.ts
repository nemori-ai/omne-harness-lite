import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import {
  Desktop,
  systemTimers,
  type DesktopHands,
  type HandAnswer,
  type HandStep,
} from '@omne-harness/computer'
import type { Allowed } from '@omne-harness/computer-contract'
import { memoryAccount, scriptedGuard } from '@omne-harness/computer/testing'
import { SUBJECT } from '@omne-harness/computer-testbed/apps'
import { Helper, helperEyes, helperGuard, helperHands, launchBySystem } from '../src/index.ts'

const TRIAL = join(import.meta.dirname, '../../computer-helper/out/trial/OMNE Trial Helper.app')
/** The helpers that are at it now, but not the programs of the testbed that have its name. */
export const helpers = (): readonly number[] => {
  try {
    const told = execFileSync('/usr/bin/pgrep', ['-f', 'computer-helper/out/trial/OMNE'], {
      encoding: 'utf8',
    })
    return told.trim().split('\n').map(Number)
  } catch {
    return []
  }
}
export const APP: Allowed = { app: SUBJECT.name, class: 'ordinary', site: null }

/** A step that went to the helper, and when: by the clock the witness writes by. */
export type Done = Readonly<{ step: HandStep; answer: HandAnswer; from: number; to: number }>
const now = () => Number(process.hrtime.bigint())
const watched = (
  hands: DesktopHands,
  seen: (done: Done) => void = () => {},
  sending: (step: HandStep) => void = () => {},
): DesktopHands => ({
  ...hands,
  async act(order) {
    const from = now()
    sending(order.step)
    const answer = await hands.act(order)
    seen({ step: order.step, answer, from, to: now() })
    return answer
  },
})

/** The desktop of this machine by the native helper. With a `box` the helper shows what is in use, as it does in earnest. */
export function realDesktop(
  box?: string,
  seen?: (done: Done) => void,
  sending?: (step: HandStep) => void,
) {
  const helper = new Helper({ launch: launchBySystem(TRIAL, box) })
  const account = memoryAccount()
  const desktop = new Desktop({
    eyes: helperEyes(helper),
    hands: watched(helperHands(helper), seen, sending),
    guard: box === undefined ? scriptedGuard() : helperGuard(helper, box),
    account,
    tell: async () => true,
    timers: systemTimers,
    owner: async () => 'mine',
    given: [],
    tenant: { changes: async () => [], denied: async () => [] },
    now: () => '',
    mark: 'm',
  })
  const textOf = async (
    scope: string,
    window: string,
    what: 'text' | 'structure',
    allowed = APP,
  ) => {
    const all = await desktop.read('mine', scope, {
      allowed,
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
  return { helper, desktop, account, textOf, refOf }
}
