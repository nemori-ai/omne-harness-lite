import type { TenantId } from '@omne-harness/public-contract'
import type { BrowserSight, BrowserTabView } from '@omne-harness/browser-protocol'
import { parseInstant } from '@omne-harness/utc-instant'
import type { BrowserClient } from '../../src/model/client.ts'

export const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}' as unknown as TenantId
export const SESSION = '0123456789abcdef'.repeat(4)

const at = (tab: string, title: string, more: object) => ({
  tab,
  url: `http://site.test/${tab}`,
  title,
  session: SESSION,
  busy: false,
  hold: { holder: 'agent', locked: false },
  ...more,
})
export const held = (more: object = {}) => ({
  holder: 'person',
  locked: false,
  operating: true,
  why: 'person',
  ...more,
})
export const agentTab = at('t1', 'Form', {}) as BrowserTabView
export const cardTab = at('t2', '', {
  hold: held({ operating: false, why: 'card' }),
}) as BrowserTabView

const instant = (text: string) => {
  const read = parseInstant(text)
  if (!read.ok) throw new Error('the instant of the fixture')
  return read.value
}
const remembered = instant('2026-12-18T00:00:00Z')
/** What is kept of one account: each field of the sign-in form on its own. */
export const username = { site: 'site.test', name: 'username', rememberedAt: remembered }
export const password = {
  ...username,
  name: 'password',
  rememberedAt: instant('2026-12-19T00:00:00Z'),
}

export const sites = [
  { site: 'ads.test', how: 'other' },
  { site: 'opened.test', how: 'opened' },
  { site: 'x.test', how: 'used', usedAt: remembered },
]

export type Answer = Readonly<{ outcome: string; body?: unknown }> | Error
const played = async (answer: Answer) => {
  if (answer instanceof Error) throw answer
  return answer
}

const TOLD = { outcome: 'succeeded', body: { agent: 'told' } }
const DONE = { outcome: 'succeeded', body: {} }

/** Values the test pushes, given out one at a time until it is ended or left. */
function stream<T>(signal: AbortSignal) {
  const waiting: T[] = []
  let end: unknown
  let wake: (() => void) | undefined
  const rouse = () => {
    wake?.()
    wake = undefined
  }
  signal.addEventListener('abort', rouse)
  const values = (async function* () {
    for (;;) {
      if (signal.aborted) return { kind: 'aborted' }
      const next = waiting.shift()
      if (next !== undefined) yield next
      else if (end !== undefined) return end
      else await new Promise<void>(resolve => (wake = resolve))
    }
  })()
  return {
    signal,
    values,
    push: (...more: T[]) => (waiting.push(...more), rouse()),
    end: (how: unknown) => ((end = how), rouse()),
  }
}

/** A client the test scripts: each operation answers what was set last; every call is kept; frames come when the test says. */
export function fakeClient(tabs: readonly BrowserTabView[] = [agentTab, cardTab]) {
  const calls: [string, any][] = []
  const script: Record<string, Answer | ((body: any) => Answer | Promise<Answer>)> = {
    'list-tabs': { outcome: 'succeeded', body: { tabs, unplaced: 0 } },
    'read-tab': ({ tab }) => ({
      outcome: 'succeeded',
      body: tabs.find(each => each.tab === tab),
    }),
    'open-tab': { outcome: 'succeeded', body: { tab: 't9' } },
    'close-tab': TOLD,
    'take-tab': TOLD,
    'lock-tab': TOLD,
    'unlock-tab': DONE,
    'return-tab': TOLD,
    'use-tab': DONE,
    'hand-file': DONE,
    'answer-tab': DONE,
    'list-remembered': { outcome: 'succeeded', body: { entries: [username, password] } },
    'list-sites': { outcome: 'succeeded', body: { sites } },
    'replace-remembered': DONE,
    'delete-remembered': DONE,
    'clear-identity': DONE,
  }
  const changes: ReturnType<typeof stream<{ kind: 'changed' }>>[] = []
  const sights: (ReturnType<typeof stream<BrowserSight>> & { open: any })[] = []
  const operation = (name: string) => async (body: unknown) => {
    calls.push([name, body])
    const answer = script[name] ?? new Error(name)
    return played(typeof answer === 'function' ? await answer(body) : answer)
  }
  const client = {
    ...Object.fromEntries(Object.keys(script).map(name => [name, operation(name)])),
    observe: {
      'observe-browser'(_open: unknown, { signal }: { signal: AbortSignal }) {
        const opened = stream<{ kind: 'changed' }>(signal)
        changes.push(opened)
        return opened.values
      },
      'observe-tab'(open: unknown, { signal }: { signal: AbortSignal }) {
        const opened = { ...stream<BrowserSight>(signal), open }
        sights.push(opened)
        return opened.values
      },
    },
  }
  const asked = (name: string) => calls.filter(([each]) => each === name).map(([, body]) => body)
  return { client: client as unknown as BrowserClient, calls, asked, script, changes, sights }
}
