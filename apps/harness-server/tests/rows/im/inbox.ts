import { notificationProtocol } from '@omne-harness/notification-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { savedTenant } from '../../r9/support.ts'
import { pollUntil } from '../../support/poll.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  tenantOf,
} from '../../support/protocol-clients.ts'
import type { ReleaseTree } from '../../support/release-tree.ts'

const recipient = { kind: 'person' } as const

/** What the person was told of the IM, read as their client reads it. */
export function inboxOf(tree: ReleaseTree) {
  const tenant = tenantOf(savedTenant(tree.home))
  const client = createClient(
    notificationProtocol,
    protocolTransport(originOf(tree.port), savedCredentials(tree.home)),
  )
  const entries = async () => {
    const read = await client['list-inbox']({
      tenant,
      recipient,
      filter: 'all',
      after: null,
      limit: 50,
    })
    if (read.outcome !== 'succeeded') throw new Error(`the inbox: ${read.outcome}`)
    return read.body.entries.filter(({ source }) => source === 'im.exchanges')
  }
  return {
    entries,
    /** Waits for the notice whose title says this, and answers with what it says. */
    async has(title: string): Promise<string> {
      const found = await pollUntil(
        `the notice ${title}`,
        async () => (await entries()).find(entry => entry.title.includes(title)),
        entry => entry !== undefined,
      )
      const { source, event } = found!
      const read = await client['read-notification']({ tenant, recipient, source, event })
      if (read.outcome !== 'succeeded') throw new Error(`the notice: ${read.outcome}`)
      return read.body.body
    },
  }
}
