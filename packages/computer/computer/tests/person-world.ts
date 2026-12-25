import type { Allowed } from '@omne-harness/computer-contract'
import { expect } from 'vitest'
import { Desktop, type AgentWord, type Heard } from '../src/index.ts'
import {
  appFacts,
  memoryAccount,
  quickTimers,
  scriptedDesktop,
  scriptedEyes,
  scriptedGuard,
  scriptedHands,
  seen,
} from '../src/testing.ts'

export const MINUTE = 60_000
export const settled = async () => {
  for (let turn = 0; turn < 40; turn += 1) await new Promise(setImmediate)
}
/** Time that stands still until a test moves it, but for the short waits of the work itself. */
function clock() {
  const quick = quickTimers()
  const waiting = new Set<{ at: number; due: () => void }>()
  let now = 0
  return {
    timers: {
      now: () => now,
      after(ms: number, due: () => void) {
        if (ms <= 5000) return quick.after(Math.min(ms, 1000), due)
        const one = { at: now + ms, due }
        waiting.add(one)
        return () => void waiting.delete(one)
      },
    },
    async pass(ms: number) {
      now += ms
      for (const one of waiting) if (one.at <= now && waiting.delete(one)) one.due()
      await settled()
    },
  }
}

export const sheet = (name: string, run: string, ...ids: readonly string[]) => ({
  facts: appFacts(name),
  run,
  windows: ids.map(id => ({
    id,
    title: `${name} ${id}`,
    elements: [seen('a', 'text field', 'March', '1'), seen('b', 'button', 'Save')],
  })),
})
type Said = AgentWord & Readonly<{ scope: string }>

/** Two applications on paper, one agent at them, and a person. */
export function world() {
  const paper = scriptedDesktop([sheet('Sheet', 'sheet#1', '7'), sheet('Mail', 'mail#1', '9')])
  const [guard, account, hands] = [scriptedGuard(), memoryAccount(), scriptedHands(paper)]
  const eyes = { ...scriptedEyes(paper) }
  const told: Said[] = []
  const closed: string[] = []
  const answers = { heard: 'heard' as Heard, closes: true }
  const time = clock()
  const make = (mark = 'm') =>
    new Desktop({
      eyes,
      hands,
      guard,
      account,
      tell: async (scope, word) => {
        told.push({ scope, ...word })
        return answers.heard
      },
      close: async (scope, token) => {
        closed.push(`${scope} ${token}`)
        return answers.closes
      },
      timers: time.timers,
      owner: async () => 'mine',
      given: [],
      tenant: { changes: async () => [], denied: async () => [] },
      now: () => '',
      mark,
    })
  const desktop = make()
  const allowed = (app: string): Allowed => ({ app, class: 'ordinary', site: null })
  const open = async (app = 'Sheet', scope = 's', on = desktop) => {
    const answer = await on.open('mine', scope, { allowed: allowed(app), window: null })
    return answer.kind === 'given' ? answer.value.window.window : answer.refusal
  }
  const act = async (window: unknown, app = 'Sheet', scope = 's', on = desktop) => {
    const fill = { do: 'fill', on: `${String(window)}:a`, where: 'all', finish: 'leave' } as const
    const steps = [
      { ...fill, text: '2' },
      { ...fill, text: '3' },
    ]
    const input = { allowed: allowed(app), window: String(window), steps, look: false }
    const answer = await on.act('mine', scope, input)
    return answer.kind === 'given' ? answer.value : answer.refusal
  }
  const read = async (window: unknown, on = desktop) => {
    const input = { window: String(window), what: 'text', scope: null, cursor: null } as const
    const answer = await on.read('mine', 's', { allowed: allowed('Sheet'), ...input })
    return answer.kind === 'given' ? 'read' : answer.refusal
  }
  const begun = async () => {
    const window = await open()
    await act(window)
    return { window, key: Object.keys(account.windows)[0]! }
  }
  return {
    paper,
    eyes,
    guard,
    account,
    hands,
    told,
    closed,
    answers,
    time,
    make,
    desktop,
    open,
    act,
    read,
    begun,
  }
}
export const WITH_PERSON = expect.objectContaining({ why: 'with-person', token: null })
export const LOCKED = { why: 'locked', what: 'window' }
