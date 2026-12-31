import {
  startSlack,
  type SlackOptions,
} from '../../../../../packages/im/im-slack/tests/stand-in/slack.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { savedTenant } from '../../r9/support.ts'
import { pollUntil } from '../../support/poll.ts'
import type { ReleaseTree } from '../../support/release-tree.ts'

export { startSlack }
export type { SlackOptions }
export const PERSON = '王宁'

/** The IM reaches the stand-in instead of Slack: the one thing a deployment says of it here. */
export const reaches = (apiUrl: string) => ({
  rowConfig: { im: { slack: { apiUrl, timeoutMs: 5_000 }, policy: { limits: { gatherMs: 200 } } } },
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
