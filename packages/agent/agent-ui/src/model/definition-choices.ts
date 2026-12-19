import { readTenantText } from '@omne-harness/public-contract'
import type { AgentClient } from './loop-driver.ts'

type Client = Pick<AgentClient, 'list-agent-definitions'>

/** One Agent definition a tenant sees: what a person picks a new session's agent from. */
export type AgentDefinitionChoice = Readonly<{
  name: string
  type: 'master' | 'non-master'
  summary: string
  /** Why no session can be made of it now, in the server's words; absent on one that can be picked. */
  unusable?: string
}>

export type AgentDefinitionChoiceListing =
  | Readonly<{ kind: 'listed'; choices: readonly AgentDefinitionChoice[] }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** The definitions a tenant sees now, for whoever shows a choice of them. */
export interface AgentDefinitionChoices {
  list(tenant: string): Promise<AgentDefinitionChoiceListing>
}

const unavailable = (reason: string) => ({ kind: 'unavailable', reason }) as const
const REFUSALS: Readonly<Record<string, string>> = {
  denied: '没有读这个账户的 Agent 定义的权限',
  'basis-unavailable': '现在读不出 Agent 定义',
}
const rank = (choice: AgentDefinitionChoice): number => (choice.type === 'master' ? 0 : 1)

/** Read at each call: what a tenant holds changes outside this client. Masters come first, each kind in the order given. */
export function createAgentDefinitionChoices(client: Client): AgentDefinitionChoices {
  return {
    async list(tenant) {
      const owner = readTenantText(tenant)
      if (owner === undefined) return unavailable('读不出当前账户')
      try {
        const listed = await client['list-agent-definitions']({ tenant: owner })
        if (listed.outcome !== 'succeeded')
          return unavailable(REFUSALS[listed.outcome] ?? '服务没有答出 Agent 定义')
        const choices: AgentDefinitionChoice[] = listed.body.definitions.map(
          ({ name, type, summary }) => ({ name, type, summary }),
        )
        // The ones the tenant holds and cannot use come last: a tenant only brings non-masters.
        const unusable = (listed.body.unusable ?? []).map(({ name, reason }) => ({
          name,
          type: 'non-master' as const,
          summary: '',
          unusable: reason,
        }))
        return {
          kind: 'listed',
          choices: [...choices.sort((a, b) => rank(a) - rank(b)), ...unusable],
        }
      } catch {
        return unavailable('连不上服务')
      }
    },
  }
}
