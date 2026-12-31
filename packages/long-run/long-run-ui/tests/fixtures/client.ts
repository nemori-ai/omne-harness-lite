import type { LongRunAskView, LongRunLineView } from '@omne-harness/long-run-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { LongRunClient } from '../../src/model/line-driver.ts'

export const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}' as unknown as TenantId
export const SCOPE = TENANT as unknown as string
export const SESSION = '0123456789abcdef'.repeat(4)

export const askOf = (no: number, more: Partial<LongRunAskView> = {}): LongRunAskView => ({
  id: `R${String(no)}`,
  says: `第 ${String(no)} 条`,
  was: null,
  next: null,
  with: 'agent',
  waits: null,
  back: null,
  met: null,
  ...more,
})
export const LINE: LongRunLineView = {
  openedBy: 'agent',
  openedAt: '2026-12-31T08:00:00.000Z',
  asks: [
    askOf(1, { says: '首页一秒内打开', next: '先压图片' }),
    askOf(2, { says: '登录怎么做', with: 'person', waits: '短信还是邮箱？' }),
    askOf(3, {
      says: '写进说明',
      with: 'nobody',
      met: { saw: '写了两行', again: '打开 CHANGELOG' },
    }),
    askOf(4, { says: '看着舒服', with: 'nobody', met: { saw: '看过了', again: null } }),
  ],
  items: [{ id: 'W3', kind: 'word', says: '图标再大一点' }],
  words: 3,
  told: { asks: ['R1 首页一秒内打开 | next: 先压图片'], open: ['W3 图标再大一点'], more: 2 },
}
export const EMPTY: LongRunLineView = {
  ...LINE,
  openedBy: 'person',
  asks: [],
  items: [],
  words: 0,
  told: { asks: [], open: [], more: 0 },
}

type Answer = Readonly<{ outcome: string; body?: unknown }> | Error
const played = async (answer: Answer) => {
  if (answer instanceof Error) throw answer
  return answer
}
export const read = (line: LongRunLineView | null): Answer => ({
  outcome: 'succeeded',
  body: { line },
})

/** A client the test scripts: each operation answers what was set last. A frame comes whenever the test says so. */
export function fakeClient(line: LongRunLineView | null = LINE) {
  const calls: [string, any][] = []
  const script: Record<'read' | 'said' | 'open', Answer> = {
    read: read(line),
    said: { outcome: 'succeeded', body: { said: [], before: null } },
    open: { outcome: 'succeeded', body: { handoffs: 'lifted' } },
  }
  const streams: { push(): void; end(): void; signal: AbortSignal }[] = []
  const answers = (name: string, of: keyof typeof script) => (body: unknown) => {
    calls.push([name, body])
    return played(script[of])
  }
  const client = {
    'read-line': answers('read-line', 'read'),
    'list-said': answers('list-said', 'said'),
    'open-line': answers('open-line', 'open'),
    observe: {
      'observe-line'(_open: unknown, { signal }: { signal: AbortSignal }) {
        let [pending, ended] = [1, false]
        let wake = () => {}
        signal.addEventListener('abort', () => wake())
        streams.push({
          push: () => ((pending += 1), wake()),
          end: () => ((ended = true), wake()),
          signal,
        })
        return (async function* () {
          for (;;) {
            if (signal.aborted || ended) return 'unavailable'
            if (pending === 0) {
              await new Promise<void>(resolve => {
                wake = resolve
              })
              continue
            }
            pending -= 1
            yield { kind: 'changed' as const }
          }
        })()
      },
    },
  } as unknown as LongRunClient
  return { client, calls, script, streams }
}
export const turns = async (): Promise<void> => {
  for (let turn = 0; turn < 12; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
}
