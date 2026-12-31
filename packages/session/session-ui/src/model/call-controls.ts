import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { refused, TENANT_UNREAD } from './notices.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'background-call' | 'stop-call'>

/** What a control on a call came to: nothing to say (it took, and the call's line will show it), or why it did not. */
export type CallSaid = Readonly<{ text: string; failed: boolean }> | null

const UNREAD: CallSaid = { text: `没有送达：${TENANT_UNREAD}`, failed: true }
const refusal = (answer: Readonly<{ outcome: string }>, prefix: string): CallSaid =>
  answer.outcome === 'succeeded'
    ? null
    : { text: refused(answer.outcome, prefix).text, failed: true }

/** Session refuses to move a call that is no longer out: there is nothing left of it to move. */
const ENDED: CallSaid = { text: '没有转到后台：这次调用已经结束，没有可转的。', failed: true }

/** The two controls of one tool call the run is waiting on. */
export class CallControls {
  readonly #client: Client

  constructor(client: Client) {
    this.#client = client
  }

  async background(scope: string, session: string, call: string): Promise<CallSaid> {
    const tenant = readTenantText(scope)
    if (tenant === undefined) return UNREAD
    const producer = { kind: 'tool', call } as const
    const controlId = crypto.randomUUID()
    const answer = await notSent(() =>
      this.#client['background-call']({ tenant, session, controlId, producer }),
    )
    return answer.outcome === 'invalid' ? ENDED : refusal(answer, '没有转到后台：')
  }

  async stop(scope: string, session: string, call: string): Promise<CallSaid> {
    const tenant = readTenantText(scope)
    if (tenant === undefined) return UNREAD
    const producer = { kind: 'tool', call } as const
    const controlId = crypto.randomUUID()
    const answer = await notSent(() =>
      this.#client['stop-call']({ tenant, session, controlId, producer }),
    )
    return refusal(answer, '没有停掉这个调用：')
  }
}
