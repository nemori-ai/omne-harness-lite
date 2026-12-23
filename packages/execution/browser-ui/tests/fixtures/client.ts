import type { TenantId } from '@omne-harness/public-contract'
import { parseInstant } from '@omne-harness/utc-instant'
import type { BrowserClient } from '../../src/model/watch.ts'

export const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}' as unknown as TenantId
export const SESSION = '0123456789abcdef'.repeat(4)

export const agentTab = { tab: 't1', url: 'http://site.test/form', title: 'Form', holder: 'agent' }
export const cardTab = {
  tab: 't2',
  url: 'http://site.test/check',
  title: '',
  holder: 'person',
  window: 'hidden',
  why: 'card',
}
export const picture = {
  bytes: new Uint8Array([137, 80, 78, 71]),
  width: 4,
  height: 3,
  takenAt: '2026-12-18T00:00:00Z',
}

const remembered = parseInstant('2026-12-18T00:00:00Z')
if (!remembered.ok) throw new Error('the instant of the fixture')
export const account = { site: 'site.test', name: 'ada', rememberedAt: remembered.value }

export const sites = [
  { site: 'ads.test', how: 'other' },
  { site: 'opened.test', how: 'opened' },
  { site: 'x.test', how: 'used', usedAt: remembered.value },
]

type Answer = Readonly<{ outcome: string; body?: unknown }> | Error
const played = async (answer: Answer) => {
  if (answer instanceof Error) throw answer
  return answer
}

/** A client the test scripts: each operation answers what was set last; every call is kept; frames come when the test says. */
export function fakeClient() {
  const calls: [string, unknown][] = []
  const script: Record<string, Answer> = {
    'list-tabs': { outcome: 'succeeded', body: { tabs: [agentTab, cardTab] } },
    'read-tab-picture': { outcome: 'succeeded', body: { tab: cardTab, picture } },
    'show-tab': { outcome: 'succeeded', body: {} },
    'hide-tab': { outcome: 'succeeded', body: {} },
    'return-tab': { outcome: 'succeeded', body: {} },
    'list-remembered': { outcome: 'succeeded', body: { entries: [account] } },
    'list-sites': { outcome: 'succeeded', body: { sites } },
    'replace-remembered': { outcome: 'succeeded', body: {} },
    'delete-remembered': { outcome: 'succeeded', body: {} },
    'clear-identity': { outcome: 'succeeded', body: {} },
  }
  const streams: { push(): void; signal: AbortSignal }[] = []
  const operation = (name: string) => (body: unknown) => (
    calls.push([name, body]),
    played(script[name] ?? new Error(name))
  )
  const client = {
    'list-tabs': operation('list-tabs'),
    'read-tab-picture': operation('read-tab-picture'),
    'show-tab': operation('show-tab'),
    'hide-tab': operation('hide-tab'),
    'return-tab': operation('return-tab'),
    'list-remembered': operation('list-remembered'),
    'list-sites': operation('list-sites'),
    'replace-remembered': operation('replace-remembered'),
    'delete-remembered': operation('delete-remembered'),
    'clear-identity': operation('clear-identity'),
    observe: {
      'observe-browser'(_open: unknown, options: { signal: AbortSignal }) {
        let pending = 0
        let wake: (() => void) | undefined
        const rouse = () => {
          wake?.()
          wake = undefined
        }
        options.signal.addEventListener('abort', rouse)
        streams.push({ push: () => ((pending += 1), rouse()), signal: options.signal })
        return (async function* () {
          for (;;) {
            if (options.signal.aborted) return 'unavailable'
            if (pending === 0) await new Promise<void>(resolve => (wake = resolve))
            if (options.signal.aborted) return 'unavailable'
            pending -= 1
            yield { kind: 'changed' }
          }
        })()
      },
    },
  }
  return { client: client as unknown as BrowserClient, calls, script, streams }
}
