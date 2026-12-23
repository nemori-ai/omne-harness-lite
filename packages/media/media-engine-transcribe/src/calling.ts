import { createHash, randomUUID } from 'node:crypto'
import type { TenantId } from '@omne-harness/legal-identity'
import type { EngineAccess, EngineOutput, Uploads } from '@omne-harness/media-contract'
import {
  decodeModelCallId,
  decodeModelOperationId,
  encodeModelInvocationRef,
  namedCallProducts,
  type Adoption,
  type ConsumerRef,
  type DurableEvidence,
  type ModelCallId,
  type ModelFailure,
  type ModelFaultCause,
  type ModelRuntime,
  type ResultPart,
  type ResultVersion,
  type Settlement,
} from '@omne-harness/model-contract'
import type { ModelGenerationPreparation } from '@omne-harness/model-contract/provider'

export const TRANSCRIPTION_CONSUMER = '@omne-harness/media-engine-transcribe'
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')
export const TRANSCRIPTION_SOURCE: Adoption = Object.freeze({
  owner: TRANSCRIPTION_CONSUMER,
  name: 'transcription-request',
  revision: '1',
  digest: sha256(`${TRANSCRIPTION_CONSUMER}:transcription-request/1`),
})
/** The work of a transcription no session asked for: a person makes a recording ready before it is sent. */
const NO_SESSION = 'no-session'
const MAX_PAGES = 4096

export type TranscriptionPorts<P> = Readonly<{
  model(): Pick<ModelRuntime<P>, 'calls' | 'consumption'> | undefined
  preparation(): ModelGenerationPreparation<P> | undefined
  uploads(): Pick<Uploads, 'begin' | 'append' | 'commit'> | undefined
  /** Who makes the call for an asking and the session whose cost it is; a session of null leaves it the tenant's alone. */
  workOf(access: EngineAccess<P>): Readonly<{ principal: P; session: string | null }> | undefined
  pollMs: number
  /** How long a call given up is still followed, so that its result is taken and its place given back. */
  letGoMs: number
  now(): number
  wait(ms: number): Promise<void>
}>

type Failed = Extract<EngineOutput, { kind: 'failed' }>
type Heard = Readonly<{ kind: 'heard'; text: string }> | Failed
export type TranscriptionAsk<P> = Readonly<{
  access: EngineAccess<P>
  model: string
  parameters: Readonly<Record<string, unknown>>
  signal: AbortSignal
}>

const failed = (reason: Failed['reason']): Failed => ({ kind: 'failed', reason })

function value<T>(decoded: { ok: T } | { failure: unknown }): T {
  if ('failure' in decoded)
    throw new TypeError('a derived identity of a transcription call is invalid')
  return decoded.ok
}

function identitiesOf(tenant: TenantId, session: string | null) {
  const position = randomUUID().replaceAll('-', '')
  const call = value(decodeModelCallId(`mcall_transcribe_${position}`))
  const operation = (stage: string) =>
    value(decodeModelOperationId(`mop_transcribe_${position}_${stage}`))
  const consumer: ConsumerRef = {
    owner: TRANSCRIPTION_CONSUMER,
    work: session ?? NO_SESSION,
    position,
    purpose: 'transcribe',
  }
  const reference = value(encodeModelInvocationRef({ tenant, call, admission: operation('admit') }))
  return { call, operation, consumer, reference }
}
type Ids = ReturnType<typeof identitiesOf>

export function transcriptionCompletion(call: ModelCallId, result: ResultVersion): DurableEvidence {
  return {
    owner: TRANSCRIPTION_CONSUMER,
    record: call,
    revision: '1',
    digest: sha256(`${call}/${result}`),
  }
}

type Handoff = Readonly<{
  call: ModelCallId
  result: ResultVersion
  consumer: ConsumerRef
  evidence: Readonly<{ kind: string; completion?: DurableEvidence }>
}>

export function verifyTranscriptionHandoff(given: Handoff): DurableEvidence | null {
  const { completion } = given.evidence
  if (given.consumer.owner !== TRANSCRIPTION_CONSUMER || given.evidence.kind !== 'processed')
    return null
  const expected = transcriptionCompletion(given.call, given.result)
  return JSON.stringify(completion) === JSON.stringify(expected) ? expected : null
}

/** Why Model took no call: a model that cannot be used now may be later, a request that does not hold never will. */
function refusalOf(failure: ModelFailure): Failed {
  if (failure.kind === 'commit-unknown') return failed('outcome-unknown')
  const ofRequest = failure.kind === 'invalid' || failure.kind === 'unsupported'
  return failed(ofRequest && failure.field !== 'model' ? 'error' : 'unavailable')
}

/** What a failed call says of the recording: refused, not served now, or gone without word of the outcome. */
const FAULTS: Readonly<Record<ModelFaultCause, Failed['reason']>> = {
  modality: 'error',
  'input-rejected': 'error',
  'input-over-limit': 'error',
  'replay-rejected': 'error',
  credential: 'unavailable',
  excluded: 'unavailable',
  'profile-withdrawn': 'unavailable',
  'policy-unavailable': 'unavailable',
  'upstream-unavailable': 'unavailable',
  persistence: 'outcome-unknown',
  'stream-lost': 'outcome-unknown',
  'runtime-lost': 'outcome-unknown',
  'upstream-protocol': 'outcome-unknown',
  'output-unavailable': 'outcome-unknown',
  unclassified: 'outcome-unknown',
}

export function createTranscriber<P>(ports: TranscriptionPorts<P>) {
  type Model = NonNullable<ReturnType<TranscriptionPorts<P>['model']>>
  type Access = EngineAccess<P>

  async function admitted(model: Model, ids: Ids, ask: TranscriptionAsk<P>) {
    const preparation = ports.preparation()
    if (preparation === undefined) return failed('unavailable')
    const { access, parameters } = ask
    const prepared = await preparation.prepare({
      ...access,
      model: ask.model,
      parameters,
      source: TRANSCRIPTION_SOURCE,
    })
    if ('failure' in prepared) return refusalOf(prepared.failure)
    const admission = await model.calls.admit({
      ...access,
      call: ids.call,
      operation: ids.operation('admit'),
      request: prepared.ok,
      consumer: ids.consumer,
    })
    return 'failure' in admission ? refusalOf(admission.failure) : null
  }

  /** Looks at the call until it has settled; null once Model cannot say or the asker gave up. */
  async function settled(model: Model, access: Access, ids: Ids, givenUp: () => boolean) {
    for (;;) {
      const known = await model.calls.inspect({ ...access, reference: ids.reference })
      if ('failure' in known || known.ok.kind === 'not-accepted') return null
      if (known.ok.state.phase === 'settled') return known.ok.state.settlement
      if (givenUp()) return null
      await ports.wait(ports.pollMs)
    }
  }

  async function read(model: Model, access: Access, ids: Ids, settlement: Settlement) {
    const opened = await model.consumption.beginRead({
      ...access,
      reference: ids.reference,
      operation: ids.operation('read'),
      result: settlement.version,
    })
    if ('failure' in opened || opened.ok.kind === 'acknowledged') return null
    const { read: lease } = opened.ok
    const scope = { ...access, call: ids.call }
    const parts: ResultPart[] = []
    try {
      let state = opened.ok.value
      for (let pages = 0; state.kind === 'reading' && pages < MAX_PAGES; pages += 1) {
        parts.push(...state.page.parts)
        if (state.page.next === null) return parts
        const next = await model.consumption.readNext({
          ...scope,
          read: lease,
          after: state.page.next,
        })
        if ('failure' in next) return null
        state = next.ok
      }
      return null
    } finally {
      await model.consumption.closeRead({ ...scope, read: lease })
    }
  }

  /** The words are read before the result is acknowledged; the acknowledgement lets Model release it. */
  async function taken(model: Model, access: Access, ids: Ids, settlement: Settlement) {
    const completed = settlement.termination.kind === 'completed'
    const parts = completed ? await read(model, access, ids, settlement) : null
    await model.consumption.acknowledge({
      ...access,
      call: ids.call,
      operation: ids.operation('acknowledge'),
      result: settlement.version,
      evidence: {
        kind: 'processed',
        completion: transcriptionCompletion(ids.call, settlement.version),
      },
    })
    return parts
  }

  /** A call given up is stopped; once it settles its result is taken, so its place is given back. */
  async function letGo(model: Model, access: Access, ids: Ids) {
    await model.calls.cancel({ ...access, call: ids.call, operation: ids.operation('cancel') })
    const until = ports.now() + ports.letGoMs
    const settlement = await settled(model, access, ids, () => ports.now() >= until)
    if (settlement !== null) await taken(model, access, ids, settlement)
  }

  async function heard(model: Model, ids: Ids, ask: TranscriptionAsk<P>): Promise<Heard> {
    const { access, signal } = ask
    const settlement = await settled(model, access, ids, () => signal.aborted)
    if (settlement === null) {
      void letGo(model, access, ids).catch(() => undefined)
      return failed('outcome-unknown')
    }
    const parts = await taken(model, access, ids, settlement)
    const { termination } = settlement
    if (termination.kind === 'failed') return failed(FAULTS[termination.fault.cause])
    if (termination.kind === 'interrupted' || parts === null) return failed('outcome-unknown')
    const words = namedCallProducts(parts).flatMap(made =>
      made.kind === 'text' ? [made.text] : [],
    )
    return { kind: 'heard', text: words.join('') }
  }

  return async (ask: TranscriptionAsk<P>): Promise<Heard> => {
    const model = ports.model()
    if (model === undefined) return failed('unavailable')
    if (ask.signal.aborted) return failed('error')
    const work = ports.workOf(ask.access)
    if (work === undefined) return failed('unavailable')
    const { tenant } = ask.access
    const own = { ...ask, access: { tenant, principal: work.principal } }
    const ids = identitiesOf(tenant, work.session)
    const refused = await admitted(model, ids, own)
    if (refused === null) return heard(model, ids, own)
    if (refused.reason === 'outcome-unknown')
      void letGo(model, own.access, ids).catch(() => undefined)
    return refused
  }
}
