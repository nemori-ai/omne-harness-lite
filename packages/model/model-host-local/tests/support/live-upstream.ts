import type { TenantId } from '@omne-harness/legal-identity'
import type { ModelRuntimeProvider, SendResource } from '@omne-harness/model'
import type {
  ConsumerRef,
  LiveModelRequest,
  LlmModelRequest,
  ModelCallId,
  ModelOperationId,
  ModelRuntime,
} from '@omne-harness/model-contract'
import type { ConformanceLive, LiveHandshakeDouble } from '@omne-harness/model-contract/conformance'
import type {
  LiveFact,
  LiveSession,
  MaterializedLiveTransport,
} from '@omne-harness/model-contract/provider'

/** The one upstream session of a live call: the facts the test plays into it. */
export type LiveUpstream = Readonly<{
  opens(): number
  /** The history the session was started with; null while it was not. */
  told(): LiveModelRequest['history'] | null
  open(history: LiveModelRequest['history']): LiveSession
  play(fact: LiveFact): void
  /** Whether the body has read every fact played so far and waits for the next. */
  drained(): boolean
}>

function liveUpstream(): LiveUpstream {
  const queue: (LiveFact | 'end')[] = []
  let wake = Promise.withResolvers<void>()
  let opens = 0
  let told: LiveModelRequest['history'] | null = null
  let waiting = false
  const play = (fact: LiveFact | 'end') => {
    queue.push(fact)
    wake.resolve()
    wake = Promise.withResolvers<void>()
  }
  return {
    opens: () => opens,
    told: () => told,
    play,
    drained: () => queue.length === 0 && waiting,
    open(history) {
      opens += 1
      told = history
      return {
        facts: {
          [Symbol.asyncIterator]: () => ({
            async next() {
              waiting = true
              while (queue.length === 0) await wake.promise
              waiting = false
              const fact = queue.shift()
              if (fact === 'end' || fact === undefined) return { done: true, value: undefined }
              return { done: false, value: fact }
            },
            async return() {
              play('end')
              return { done: true, value: undefined }
            },
          }),
        },
        input: { send: () => 'sent', media: () => 'sent', close: () => {} },
      }
    },
  }
}

export function liveUpstreams() {
  const made = new Map<ModelCallId, LiveUpstream>()
  return {
    of(call: ModelCallId): LiveUpstream {
      const known = made.get(call)
      if (known !== undefined) return known
      const created = liveUpstream()
      made.set(call, created)
      return created
    },
    /** Closes every session, so every live call can settle. */
    dispose() {
      for (const upstream of made.values()) upstream.play({ kind: 'closed' })
    },
  }
}

/** A send resource whose binding opens the call's upstream session instead of starting a request. */
export function liveResource(
  upstream: LiveUpstream,
  receipt: MaterializedLiveTransport['receipt'],
): SendResource {
  return {
    transport: {
      async prepare(request, _supplier, { device }) {
        const history = request.kind === 'live' ? request.history : []
        // A direct session is made and the device answered, as the transport does.
        const open = () => {
          const session = upstream.open(history)
          void device?.answer(`answer to ${device.offer}`)
          return session
        }
        return {
          ok: {
            async materialize() {
              return { ok: { receipt, open, close: async () => {} } }
            },
            close: async () => {},
          },
        }
      },
    },
    openWithCredential: (materialized, _secrets, signal) => materialized.open(signal),
    startWithCredential() {
      throw new Error('a live binding starts no request')
    },
    release: async () => {},
  }
}

/** A live request on the profile and suppliers of a chat request, taking text and voice in. */
export function liveRequestOf(request: LlmModelRequest): LiveModelRequest {
  const { profile, suppliers, retryPolicy, source } = request
  return {
    kind: 'live',
    profile,
    suppliers,
    fallback: false,
    retryPolicy,
    source,
    input: ['text', 'voice'],
    instructions: 'Answer the caller briefly.',
    history: [],
    voice: null,
    media: { via: 'link', audio: 'pcm16' },
  }
}

type Settled = (call: ModelCallId) => Promise<boolean>

/**
 * The live part of a conformance subject over a real runtime: the calls go to the process that holds
 * the body, and losing the body hands them to a successor over the same store, which holds none.
 */
export function liveSubjectPart(
  input: Readonly<{
    runtime: ModelRuntime<unknown>
    principal: unknown
    tenant: TenantId
    consumer: ConsumerRef
    request: LiveModelRequest
    upstreams: ReturnType<typeof liveUpstreams>
    process: ModelRuntimeProvider<unknown>
    successor(): ModelRuntimeProvider<unknown>
    settled: Settled
    callOf(label: string): ModelCallId
    operationOf(label: string): ModelOperationId
    until(check: () => boolean | Promise<boolean>, label: string): Promise<void>
    handshake: LiveHandshakeDouble
  }>,
): ConformanceLive<unknown> {
  let current = input.process
  const { tenant } = input
  const admitted = async (label: string, request: LiveModelRequest) => {
    const call = input.callOf(`live-${label}`)
    const answer = await input.runtime.calls.admit({
      principal: input.principal,
      tenant,
      call,
      operation: input.operationOf(`admit-live-${label}`),
      request,
      consumer: input.consumer,
    })
    if ('failure' in answer)
      throw new Error(`live admission refused: ${JSON.stringify(answer.failure)}`)
    return call
  }
  return {
    direct: {
      handshake: input.handshake,
      async admit(label, handshake) {
        const call = await admitted(label, {
          ...input.request,
          media: { via: 'direct', handshake },
        })
        const asked = () => input.handshake.calls().some(each => each.input.call === call)
        await input.until(
          () =>
            current.holdsLiveBody({ tenant, call }) ||
            (asked() && input.upstreams.of(call).opens() === 0),
          `the live body or the refusal of ${call}`,
        )
        return { tenant, call }
      },
      sessions: async ({ call }) => input.upstreams.of(call).opens(),
    },
    calls: {
      command: given => current.live.command(given),
      end: given => current.live.end(given),
      media: given => current.live.media(given),
    },
    async admit(label, history) {
      const call = await admitted(
        label,
        history === undefined ? input.request : { ...input.request, history },
      )
      await input.until(() => current.holdsLiveBody({ tenant, call }), `the live body of ${call}`)
      return { tenant, call }
    },
    async upstream({ call, step }) {
      const upstream = input.upstreams.of(call)
      upstream.play(step === 'open' ? { kind: 'opened', expiresAt: null } : { kind: 'closed' })
      if (step === 'open') await input.until(() => upstream.drained(), `the opening of ${call}`)
      else await input.until(() => input.settled(call), `the settlement of ${call}`)
    },
    async opening({ call }) {
      return input.upstreams.of(call).told()
    },
    async loseBody() {
      current = input.successor()
    },
  }
}
