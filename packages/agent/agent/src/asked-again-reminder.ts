import { createHash } from 'node:crypto'
import type { AgentExecutionId } from '@omne-harness/agent-contract'
import type { BlockId } from '@omne-harness/content-block'
import type { Message } from './identities.ts'

const TEXT =
  'You are asked once more about this conversation as it stands: nothing was added to it since you were last asked. When this request names an output format, give what that format describes. Otherwise go on from your last reply, and do not repeat it.'

/** The line before a main model call that would follow a reply of the agent itself: not every model takes a request that ends with one. */
export function askedAgainReminder(execution: AgentExecutionId, call: number): Message {
  const body = createHash('sha256')
    .update(JSON.stringify([execution, call, 'again']))
    .digest('hex')
    .slice(0, 40)
  return {
    id: `msg_${body}_again` as Message['id'],
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: `blk_${body}_again` as BlockId,
        visibility: { toHuman: false, toModel: true },
        text: TEXT,
      },
    ],
  }
}
