// The send of each call that the send boundary may still hold, so that the driver lets it go once it will not make that send again.
import { tenantCodec } from '@omne-harness/legal-identity'
import type { Reply } from '@omne-harness/model-contract'
import type {
  ModelSendBoundary,
  SendDemand,
  SendResult,
} from '@omne-harness/model-contract/provider'
import { drivable } from './commands/execution-write.ts'

type Call<P> = Pick<SendDemand<P>, 'tenant' | 'call'>
type Stage<P> = Readonly<{ kind: string; demand?: SendDemand<P> }> | undefined

export function createHeldSends<P>(boundary: ModelSendBoundary<P>) {
  const held = new Map<string, SendDemand<P>>()
  const keyOf = (input: Call<P>): string | null => {
    const tenant = tenantCodec.encode(input.tenant)
    return tenant.ok ? JSON.stringify([tenant.value, input.call]) : null
  }
  async function letGo(key: string): Promise<void> {
    const demand = held.get(key)
    if (demand === undefined) return
    held.delete(key)
    await boundary.letGo?.(demand).catch(() => undefined)
  }
  return {
    /** Sends; another send of the same call that this one replaces is let go first. */
    async send(demand: SendDemand<P>, signal: AbortSignal): Promise<SendResult> {
      const key = keyOf(demand)
      if (key === null) return boundary.send(demand, signal)
      if (held.get(key) !== demand) await letGo(key)
      held.set(key, demand)
      const sent = await boundary.send(demand, signal)
      if (sent.kind === 'started' || sent.kind === 'started-live') held.delete(key)
      return sent
    },
    /** After a drive: unless the call stays on this send and is woken again, the send is let go. */
    async settle(input: Call<P>, stage: Stage<P>, ran: Awaited<Reply<void>>): Promise<void> {
      const key = keyOf(input)
      if (key === null) return
      const staying =
        (stage?.kind === 'send' || stage?.kind === 'unsent') && stage.demand === held.get(key)
      if (staying && !('failure' in ran && !drivable(ran.failure))) return
      await letGo(key)
    },
  }
}
