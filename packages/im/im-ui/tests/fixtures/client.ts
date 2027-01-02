import type {
  ImAccountView,
  ImBriefView,
  ImExchangeView,
  ImPlatformView,
} from '@omne-harness/im-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ImClient } from '../../src/model/im-driver.ts'

export const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}' as unknown as TenantId
export const SCOPE = TENANT as unknown as string
export const AT = '2027-01-01T00:00:00.000Z'
export const SLACK: ImPlatformView = {
  platform: 'slack',
  title: 'Slack',
  keys: [{ item: 'botToken', title: 'Bot User OAuth Token', hint: 'xoxb-' }],
  steps: [
    { says: '建一个应用', link: 'https://api.slack.com/apps' },
    { says: '不是网址的一步', link: 'javascript:alert(1)' },
  ],
}
export const accountOf = (more: Partial<ImAccountView> = {}): ImAccountView => ({
  account: 'slack',
  platform: 'slack',
  state: 'linked',
  faults: [],
  name: 'wang-assistant',
  since: AT,
  ...more,
})
export const exchangeOf = (id: string, more: Partial<ImExchangeView> = {}): ImExchangeView => ({
  id,
  with: '小李',
  place: 'private',
  state: 'talking',
  why: null,
  answers: 'conversation',
  session: 's-1',
  waiting: false,
  lastAt: AT,
  ...more,
})

export const briefOf = (more: Partial<ImBriefView> = {}): ImBriefView => ({
  id: 'slack/group/C1',
  account: 'slack',
  kind: 'group',
  whom: 'C1',
  name: '华东',
  says: '问进度照台账答。报价先问我。',
  workspace: 'w-1',
  instance: 'i-1',
  target: 'slack/group/C1',
  version: '1',
  ...more,
})

type Answer = Readonly<{ outcome: string; body?: unknown }> | Error
export const succeeded = (body: unknown): Answer => ({ outcome: 'succeeded', body })

/** A client the test scripts: each operation answers what was set last. A frame comes whenever the test says so. */
export function fakeClient() {
  const calls: [string, Record<string, unknown>][] = []
  const script: Record<string, Answer> = {
    'read-accounts': succeeded({ accounts: [accountOf()], platforms: [SLACK] }),
    'list-exchanges': succeeded({ exchanges: [exchangeOf('e1')], before: null }),
    'read-exchange': succeeded({ messages: [], before: null }),
    'read-briefs': succeeded({ briefs: [], most: 2_000, model: 'openai/gpt-5' }),
  }
  const streams: { push(): void; signal: AbortSignal }[] = []
  const operation = (name: string) => async (body: Record<string, unknown>) => {
    calls.push([name, body])
    const answer = script[name] ?? { outcome: 'basis-unavailable' }
    if (answer instanceof Error) throw answer
    return answer
  }
  const names = [
    ...Object.keys(script),
    'connect-platform',
    'take-over',
    'hand-back',
    'write-brief',
    'remove-brief',
    'find-whom',
    'read-services',
  ]
  const client = {
    ...Object.fromEntries(names.map(name => [name, operation(name)])),
    observe: {
      'observe-im'(_open: unknown, { signal }: { signal: AbortSignal }) {
        let pending = 1
        let wake = () => {}
        signal.addEventListener('abort', () => wake())
        streams.push({ push: () => ((pending += 1), wake()), signal })
        return (async function* () {
          for (;;) {
            if (signal.aborted) return
            if (pending > 0) {
              pending -= 1
              yield { kind: 'changed' as const }
              continue
            }
            await new Promise<void>(resolve => {
              wake = resolve
            })
          }
        })()
      },
    },
  } as unknown as ImClient
  const asked = (name: string) => calls.filter(([each]) => each === name).map(([, body]) => body)
  return { client, script, streams, asked }
}
export const turns = async (): Promise<void> => {
  for (let turn = 0; turn < 12; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
}
