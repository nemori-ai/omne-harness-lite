import {
  KEYS,
  startSlack,
  type SlackOptions,
} from '../../../../../packages/im/im-slack/tests/stand-in/slack.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { savedTenant } from '../../r9/support.ts'
import { pollUntil } from '../../support/poll.ts'
import {
  toolCallsByRequest,
  type ReleaseTree,
  type ScriptedToolCall,
} from '../../support/release-tree.ts'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'

export { startSlack }
export type Slack = Awaited<ReturnType<typeof startSlack>>
export type { SlackOptions }
export const PERSON = '王宁'

/** The IM reaches the stand-in instead of Slack: the one thing a deployment says of it here. */
export const reaches = (apiUrl: string) => ({
  rowConfig: {
    im: {
      slack: { apiUrl, timeoutMs: 5_000 },
      policy: { limits: { gatherMs: 200, jobMs: 1_000 } },
    },
  },
})

/** The person links their company IM as they do in the application. */
export function person(tree: ReleaseTree) {
  const { im: client, assets } = tree.clients
  const tenant = tenantOf(savedTenant(tree.home))
  let operations = 0
  const operation = () => `op-${String((operations += 1))}`
  const accounts = async () => {
    const read = await client['read-accounts']({ tenant })
    if (read.outcome !== 'succeeded') throw new Error(`the accounts: ${read.outcome}`)
    return read.body
  }
  const fills = async (item: string, value: string, isSecret: boolean, name = 'slack') => {
    const owner = { kind: 'asset', category: 'im-account', name } as const
    const before = await assets['describe-setting']({ tenant, owner, item })
    if (before.outcome !== 'succeeded') throw new Error(`the setting ${item}: ${before.outcome}`)
    const written = await assets['set-setting']({
      tenant,
      owner,
      item,
      operation: operation(),
      expectedRevision: before.body.item.revision,
      value: isSecret
        ? { kind: 'secret', secret: value }
        : { kind: 'ordinary', value: { kind: 'string', value } },
    })
    if (written.outcome !== 'succeeded') throw new Error(`${item}: ${JSON.stringify(written)}`)
  }
  return {
    client,
    tenant,
    accounts,
    fills,
    connects: (platform = 'slack') =>
      client['connect-platform']({ tenant, platform, operation: operation() }),
    stands: (state: string) =>
      pollUntil(
        `the account to be ${state}`,
        async () => (await accounts()).accounts[0],
        account => account?.state === state,
      ),
  }
}
export type Person = ReturnType<typeof person>

/** Links the account and waits until it hears. */
export async function links(tree: ReleaseTree): Promise<Person> {
  const me = person(tree)
  await me.connects()
  await me.fills('person', PERSON, false)
  await me.fills('appToken', KEYS.appToken, true)
  await me.fills('botToken', KEYS.botToken, true)
  await me.stands('linked')
  return me
}

export const call = (id: string, command: string, params: object): ScriptedToolCall => ({
  id,
  tool: 'IM',
  arguments: JSON.stringify({ command, intent: 'ask a colleague', params }),
})
/** An agent that makes these calls, request by request, and ends its turn where there are none. */
export function agentThat(
  steps: readonly ((asked: Asked) => readonly ScriptedToolCall[])[],
  isMine: (asked: Asked) => boolean = () => true,
) {
  const requests: Asked[] = []
  const script = toolCallsByRequest(asked => {
    if (!isMine(asked)) return []
    requests.push(asked)
    return steps[requests.length - 1]?.(asked) ?? []
  })
  return { requests, script }
}

const SLACK_THERE = async (me: Person): Promise<string> => {
  const { boundAs } = await me.stands('linked').then(account => account ?? { boundAs: undefined })
  if (boundAs === undefined) throw new Error('nobody can be bound there')
  return boundAs
}
/** What the person does in the application for their own account there. */
export const ownAccount = (tree: ReleaseTree, me: Person) => {
  const { identity } = tree.clients
  const bound = async () => {
    const read = await identity['list-bound-accounts']({})
    if (read.outcome !== 'succeeded') throw new Error(`what is bound: ${read.outcome}`)
    return read.body.accounts.map(({ platform, account }) => `${platform}:${account}`)
  }
  return {
    bound,
    async code(): Promise<string> {
      const asked = await identity['begin-account-binding']({ platform: await SLACK_THERE(me) })
      if (asked.outcome !== 'succeeded') throw new Error(`a code: ${asked.outcome}`)
      return asked.body.code
    },
    takesOff: async () =>
      (await identity['remove-account-binding']({ platform: await SLACK_THERE(me) })).outcome,
  }
}
/** Binds who is `me` in the stand-in by sending the code in private, and gives that private talk. */
export async function binds(tree: ReleaseTree, me: Person, slack: Slack): Promise<string> {
  const own = ownAccount(tree, me)
  const mine = await slack.open('me')
  await slack.say('me', mine, await own.code())
  await pollUntil('the account to be bound', own.bound, accounts => accounts.length === 1)
  return mine
}
