import type { AgentModelReceiver } from '@omne-harness/agent'
import { succeed } from '@omne-harness/operation-result'
import type {
  ConsumerRef,
  ControlState,
  LiveCommandOutcome,
  LiveFrame,
  ModelCallId,
  ModelFailure,
  ModelInvocationRef,
  ModelLiveCalls,
  ModelRuntime,
} from '@omne-harness/model-contract'
import { COORDINATOR, TENANT } from './world.ts'

type Phase = 'connecting' | 'open' | 'closing' | 'settled'
type Held = {
  call: ModelCallId
  reference: ModelInvocationRef
  consumer: ConsumerRef
  phase: Phase
  control: ControlState
  cancelled: boolean
  readonly commands: Map<string, LiveCommandOutcome | 'pending'>
}

const refused = (field: string, reason: string): { failure: ModelFailure } => ({
  failure: { kind: 'invalid', field, reason },
})

/** The live calls of a line world: each one its loop opened, held by the test, answering as the live contract says. */
export function liveDouble(options: Readonly<{ opens: boolean }> = { opens: true }) {
  const calls: Held[] = []
  const holds = new Map<string, PromiseWithResolvers<void>>()
  let receiver: AgentModelReceiver<unknown> | undefined
  const holdOf = (call: string) => {
    const known = holds.get(call) ?? Promise.withResolvers<void>()
    holds.set(call, known)
    return known
  }
  const find = (call: ModelCallId) => calls.find(item => item.call === call)
  const phased = (phase: Phase) => refused('phase', phase === 'connecting' ? 'not-open' : phase)
  const liveCalls: ModelLiveCalls<unknown> = {
    async command(input) {
      const held = find(input.call)
      if (held === undefined) return refused('call', 'not-found')
      const known = held.commands.get(input.operation)
      if (known !== undefined) return succeed({ state: 'seen', outcome: known })
      if (held.phase !== 'open') return phased(held.phase)
      held.commands.set(input.operation, 'pending')
      return succeed({ state: 'taken' })
    },
    async end(input) {
      const held = find(input.call)
      if (held === undefined) return refused('call', 'not-found')
      if (held.phase === 'connecting') return phased(held.phase)
      if (held.phase === 'open') {
        held.phase = 'closing'
        const { operation } = input
        held.control = {
          kind: 'requested',
          intent: 'end',
          operation,
          propagation: 'sent',
          upstream: 'unknown',
        }
      }
      return succeed(held.control)
    },
    async media() {
      return {
        failure: { kind: 'unavailable', dependency: 'live-call', diagnostic: 'no media here' },
      }
    },
  }
  return {
    liveCalls,
    calls: (): readonly Held[] => calls,
    hold: (call: string) => holdOf(call).promise,
    wrapModels(models: ModelRuntime<unknown>): ModelRuntime<unknown> {
      return {
        ...models,
        calls: {
          ...models.calls,
          async admit(input) {
            const admitted = await models.calls.admit(input)
            if ('ok' in admitted && input.request.kind === 'live')
              calls.push({
                call: input.call,
                reference: admitted.ok.reference,
                consumer: input.consumer,
                phase: options.opens ? 'open' : 'connecting',
                control: { kind: 'none' },
                cancelled: false,
                commands: new Map(),
              })
            return admitted
          },
          async cancel(input) {
            const held = find(input.call)
            if (held === undefined) return models.calls.cancel(input)
            held.cancelled = true
            if (held.phase !== 'settled') held.phase = 'closing'
            const { operation } = input
            const requested = { kind: 'requested', intent: 'cancel', operation } as const
            held.control = { ...requested, propagation: 'sent', upstream: 'unknown' }
            return succeed(held.control)
          },
        },
      }
    },
    wrapModelReceiver(given: AgentModelReceiver<unknown>) {
      receiver = given
      return given
    },
    async frames(at: number, frames: readonly LiveFrame[]) {
      const held = calls[at]
      if (held === undefined || receiver === undefined) throw new Error('no such live call')
      const seqs = frames.flatMap(frame =>
        'gap' in frame ? [frame.gap.from, frame.gap.to] : [frame.seq],
      )
      const key = {
        kind: 'live',
        reference: held.reference,
        from: Math.min(...seqs),
        to: Math.max(...seqs),
      } as const
      return receiver.push({
        access: { principal: COORDINATOR, tenant: TENANT },
        delivery: { kind: 'live', key, consumer: held.consumer, frames },
        signal: new AbortController().signal,
      })
    },
    close(at: number) {
      const held = calls[at]
      if (held === undefined) throw new Error('no such live call')
      held.phase = 'settled'
      holdOf(held.call).resolve()
    },
  }
}
