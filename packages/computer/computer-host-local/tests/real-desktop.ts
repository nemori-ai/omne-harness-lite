import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import {
  Desktop,
  systemTimers,
  type DesktopHands,
  type DesktopPolicy,
  type HandAnswer,
  type HandStep,
} from '@omne-harness/computer'
import type { Allowed } from '@omne-harness/computer-contract'
import { memoryAccount, scriptedGuard } from '@omne-harness/computer/testing'
import type { Verdict } from '@omne-harness/computer-testbed'
import { SUBJECT } from '@omne-harness/computer-testbed/apps'
import type { TestContext } from 'vitest'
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

const PERSON_NS = 3e9
/** What no program did: the pointer that moved, and what changed hands right after that, as with a click elsewhere. */
export const ofPrograms = ({ disturbances }: Verdict) => {
  const moved = disturbances.filter(({ part }) => part === 'pointer').map(({ t }) => t)
  return disturbances.filter(
    ({ part, t }) =>
      part !== 'pointer' && !moved.some(before => before <= t && t - before < PERSON_NS),
  )
}
/** Nothing seen proves nothing where the witness slept or the person was at it: said last, so that a fault is one first. */
export function provenBy(verdict: Verdict, context: TestContext): void {
  if (!verdict.awake) context.skip('the witness did not see all of it: to be run again')
  if (ofPrograms(verdict).length < verdict.disturbances.length)
    context.skip('the person was at the pointer: to be run again')
}

/** The desktop of this machine by the native helper. With a `box` the helper shows what is in use, as it does in earnest. */
export function realDesktop(
  box?: string,
  seen?: (done: Done) => void,
  sending?: (step: HandStep) => void,
  policy: Partial<DesktopPolicy> = {},
) {
  const helper = new Helper({
    launch: launchBySystem(TRIAL, box),
    log: line => void process.stdout.write(`${line}\n`),
  })
  const account = memoryAccount()
  const desktop = new Desktop({
    eyes: helperEyes(helper),
    hands: watched(helperHands(helper), seen, sending),
    guard: box === undefined ? scriptedGuard() : helperGuard(helper, box),
    account,
    tell: async () => 'heard',
    close: async () => true,
    timers: systemTimers,
    owner: async () => 'mine',
    given: [],
    tenant: { changes: async () => [], denied: async () => [] },
    now: () => '',
    mark: 'm',
    policy,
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
