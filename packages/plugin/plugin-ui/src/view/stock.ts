import type { PluginProtocol, StockedPluginView } from '@omne-harness/plugin-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'

export type StockRead =
  | Readonly<{ kind: 'read'; plugins: readonly StockedPluginView[] }>
  | Readonly<{ kind: 'unavailable' }>

export type StockInstalled =
  /** `told`: words for a person where it is not simply installed and enabled. */
  | Readonly<{ kind: 'done'; told: string | null }>
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'refused'; text: string }>

export type StockInstallAsked = Readonly<{
  operation: string
  name: string
  version: string
  replace: boolean
}>

/** What the application came with that the signed-in tenant may install. */
export type StockFace = Readonly<{
  read(): Promise<StockRead>
  install(asked: StockInstallAsked): Promise<StockInstalled>
}>

const CONFLICT = {
  'held-other': '你手上的那一份和它不是同一版，没有动它。',
  'stock-other': '随应用带来的换了一版，看过再装。',
  operation: '这一次没有装上，再按一次。',
  changed: '装的时候那一份刚好变了，看过再装。',
} as const
const TOLD = {
  enabled: null,
  disabled: '装上了这一版。它仍停用着，启用之后才生效。',
  removed: '这一次装上过，后来又移除了。',
  replaced: '这一次装上过，后来换成了别的版。',
  unread: '装上了。现在读不出它启用着没有。',
} as const
const REFUSED = {
  denied: '你现在不能替这个空间装东西。',
  'not-found': '它已经不在可以装上的里面了。',
  'not-committed': '它没有装上：这一份不合规矩。',
} as const
const NOT_NOW = '现在装不了，过一会儿再试。'

const refused = (text: string): StockInstalled => ({ kind: 'refused', text })

export function stockOf(client: ClientOf<PluginProtocol>, text: string): StockFace | undefined {
  const tenant = readTenantText(text)
  if (tenant === undefined) return undefined
  return {
    async read() {
      const answer = await client['list-stock']({ tenant }).catch(() => null)
      return answer?.outcome === 'succeeded'
        ? { kind: 'read', plugins: answer.body.plugins }
        : { kind: 'unavailable' }
    },
    async install(asked) {
      const answer = await client['install-stock']({ tenant, ...asked }).catch(() => null)
      switch (answer?.outcome) {
        case 'succeeded':
          return { kind: 'done', told: TOLD[answer.body.now] }
        case undefined:
        case 'uncertain':
        case 'unknown':
          return { kind: 'unknown' }
        case 'conflict':
          return refused(CONFLICT[answer.body.reason])
        case 'denied':
        case 'not-found':
        case 'not-committed':
          return refused(REFUSED[answer.outcome])
        default:
          return refused(NOT_NOW)
      }
    },
  }
}
