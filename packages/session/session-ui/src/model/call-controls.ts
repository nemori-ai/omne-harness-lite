import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { refused } from './notices.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'background-call' | 'stop-call'>

/** What a control on a call came to: nothing to say (it took), a request on its way, or why it did not happen. */
export type CallSaid = Readonly<{ text: string; failed: boolean }> | null

const UNREAD: CallSaid = { text: '租户读不懂', failed: true }
const refusal = (answer: Readonly<{ outcome: string }>, prefix: string): CallSaid =>
  answer.outcome === 'succeeded'
    ? null
    : { text: refused(answer.outcome, prefix).text, failed: true }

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
    if (answer.outcome === 'succeeded' && answer.body.kind === 'requested')
      return { text: '已请求转到后台，工具还没接手', failed: false }
    return refusal(answer, '没有转到后台：')
  }

  async stop(scope: string, session: string, call: string): Promise<CallSaid> {
    const tenant = readTenantText(scope)
    if (tenant === undefined) return UNREAD
    const producer = { kind: 'tool', call } as const
    const controlId = crypto.randomUUID()
    const answer = await notSent(() =>
      this.#client['stop-call']({ tenant, session, controlId, producer }),
    )
    if (answer.outcome === 'succeeded') return { text: '已请求停掉，还没证实停下', failed: false }
    return refusal(answer, '没有停掉这个调用：')
  }
}
