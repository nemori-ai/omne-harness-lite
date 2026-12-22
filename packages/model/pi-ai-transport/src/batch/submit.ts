// A chat request sent as a batch of one: the body its engine writes, without what a batch refuses, under the head the
// provider's batches take. The provider's text names the address and the interface; nothing here knows the provider.
import type { JsonValue } from '@omne-harness/json-text'
import type { ModelFault, Supplier, TransportFailure } from '@omne-harness/model-contract'
import type { Outcome } from '@omne-harness/operation-result'
import { bool, list, object, text } from '../chat-completions/json.ts'
import { isEngineEndpoint, type CheckedBatches, type EngineEndpoint } from '../config.ts'
import type { PiResponseDecoder } from '../family.ts'
import type { PiRequestSend } from '../send.ts'
import { membersOf, textOf } from './reply.ts'

/** The one request of a batch is found again in its results by this name. */
export const ONLY_REQUEST = 'one'

/** What an interface's batches refuse of a request its stream takes: measured on real batches (packages/model/docs/specs/batch-first-call.md). */
const REFUSED: Readonly<Record<EngineEndpoint, readonly (readonly [string, string])[]>> = {
  'chat-completions': [],
  messages: [['thinking', 'block_binding']],
  responses: [],
}

/** A batch is pinned beside its model: a pin inside the request does not hold it. */
function pinOf(body: Readonly<Record<string, JsonValue | undefined>>): JsonValue | undefined {
  const only = membersOf(body['provider'])['order']
  return only === undefined ? undefined : object({ only, allow_fallbacks: bool(false) })
}

function without(value: JsonValue | undefined, name: string): JsonValue | undefined {
  if (value?.kind !== 'object') return value
  return { ...value, entries: value.entries.filter(entry => entry.key !== name) }
}

/** The request as a batch takes it: the body its engine writes, without what a batch refuses. */
function requestOf(body: JsonValue, endpoint: EngineEndpoint): JsonValue {
  const { stream: _stream, provider: _provider, ...kept } = membersOf(body)
  const taken = Object.fromEntries(
    Object.entries(kept).map(([key, value]) => {
      const refused = REFUSED[endpoint].filter(([holder]) => holder === key)
      return [key, refused.reduce((whole, [, name]) => without(whole, name), value)]
    }),
  )
  return object(taken)
}

function submissionOf(body: JsonValue, endpoint: EngineEndpoint, path: string, model: string) {
  return {
    kind: 'object' as const,
    // The requests come last: the gateway reads the head before it takes them.
    entries: Object.entries({
      endpoint: text(path),
      model: text(model),
      provider: pinOf(membersOf(body)),
      requests: list([object({ custom_id: text(ONLY_REQUEST), body: requestOf(body, endpoint) })]),
    }).flatMap(([key, value]) => (value === undefined ? [] : [{ key, value }])),
  }
}

/** The one line of a file of requests. */
const lineOf = (body: JsonValue, endpoint: EngineEndpoint, path: string): JsonValue =>
  object({
    custom_id: text(ONLY_REQUEST),
    method: text('POST'),
    url: text(path),
    body: requestOf(body, endpoint),
  })

const protocol = (diagnostic: string): { failure: ModelFault } => ({
  failure: { cause: 'upstream-protocol', diagnostic, upstreamStatus: null },
})

/** Reads the answer to a submission: the batch the provider stored, followed and stopped under its own address. */
function submissionDecoder(batches: CheckedBatches): PiResponseDecoder {
  let submitted = false
  return {
    accept(frame) {
      if (frame.kind === 'end-marker') return { ok: [] }
      const id = textOf(membersOf(frame.value)['id'])
      if (id === null || id === '') return protocol('batch-submission-without-id')
      submitted = true
      const poll = `${batches.url.href}/${encodeURIComponent(id)}`
      const job = { id, poll, result: null, cancel: batches.cancels ? `${poll}/cancel` : null }
      return { ok: [{ kind: 'submitted', job }] }
    },
    end: () => (submitted ? { ok: [] } : protocol('batch-no-submission')),
  }
}

/** The same request, sent through the provider's batches; unsupported where the provider names none for its interface. */
export function batchOf(
  send: PiRequestSend,
  batches: CheckedBatches | undefined,
  supplier: Supplier,
): Outcome<PiRequestSend, TransportFailure> {
  const { endpoint } = send
  const path = isEngineEndpoint(endpoint) ? batches?.paths[endpoint] : undefined
  if (batches === undefined || path === undefined || !isEngineEndpoint(endpoint))
    return { failure: { kind: 'unsupported', field: 'route.batches', adapter: send.adoption } }
  const { files } = batches
  return {
    ok: {
      ...send,
      encode(...input) {
        const encoded = send.encode(...input)
        if (!('ok' in encoded)) return encoded
        const { body: plain } = encoded.ok
        const body =
          files === undefined
            ? submissionOf(plain, endpoint, path, supplier.model)
            : lineOf(plain, endpoint, path)
        return { ok: { ...encoded.ok, body } }
      },
      createDecoder: () => submissionDecoder(batches),
      ...(files === undefined ? {} : { filed: { files, endpoint: path } }),
    },
  }
}
