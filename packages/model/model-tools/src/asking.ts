import { createHash, randomUUID } from 'node:crypto'
import {
  namedCallEnd,
  resolveModelInvocationRef,
  type ConsumerRef,
  type DurableEvidence,
  type ModelCallId,
  type ModelDelivery,
  type ModelInvocationRef,
  type ModelResultReceiver,
  type ResultVersion,
} from '@omne-harness/model-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  argumentProblems,
  callFailureText,
  type CallFailure,
} from '@omne-harness/tool-contract/provider'
import { requestOf } from './forming.ts'
import { modelCallOf } from './identities.ts'
import { contentOf, generationContent } from './outcome.ts'
import type { ModelsCallSource } from './port.ts'
import { OWNER, readModelsParams, type ArgumentsOf, type CallCommand } from './protocol.ts'
import { isReading, readingOf } from './reading.ts'
import { inspectModel, listProviders, searchModels, type Answer } from './queries.ts'

/** The consumer owner of a Model call made by a caller that is no tool call: it waits itself, and nothing brings it the result later. */
export const MODELS_ASKER_CONSUMER = `${OWNER}/asker`

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

export function askerCompletion(call: ModelCallId, result: ResultVersion): DurableEvidence {
  return {
    owner: MODELS_ASKER_CONSUMER,
    record: call,
    revision: '1',
    digest: sha256(`${call}/${result}`),
  }
}

type Handoff = Readonly<{
  call: ModelCallId
  result: ResultVersion
  consumer: ConsumerRef
  evidence: Readonly<{ kind: string; custody?: DurableEvidence }>
}>

export function verifyAskerHandoff(given: Handoff): DurableEvidence | null {
  const { custody, kind } = given.evidence
  if (given.consumer.owner !== MODELS_ASKER_CONSUMER || kind !== 'retained') return null
  const expected = askerCompletion(given.call, given.result)
  return JSON.stringify(custody) === JSON.stringify(expected) ? expected : null
}

export type Asked =
  | Readonly<{ kind: 'done'; value: unknown }>
  | Readonly<{ kind: 'running'; call: string }>
  | Readonly<{ kind: 'refused'; why: string }>
  | Readonly<{ kind: 'unavailable'; why: string }>
  | Readonly<{ kind: 'unknown' }>

export type Pause = Readonly<{ promise: Promise<unknown>; cancel(): void }>
export type ModelsAskingPorts = Readonly<{
  after(ms: number): Pause
  keptMs: number
}>

export type AskerSource = Omit<ModelsCallSource, 'call' | 'byProgram' | 'course' | 'session'>
export type AskerIdentity = Readonly<{
  work: string
  asker: string
}>

type Result = Extract<ModelDelivery, { kind: 'result' }>
type Held = Readonly<{
  asker: string
  purpose: CallCommand
  ended: Promise<Result | undefined>
  bring(result: Result | undefined): void
  kept: Pause | null
}>
type Command = 'providers' | 'search' | 'inspect' | CallCommand

const NOT_YOURS: Asked = {
  kind: 'refused',
  why: 'this is no call you made, or it was taken, or it is kept no longer',
}

const UNREADABLE: Asked = { kind: 'refused', why: 'what the call gave cannot be read' }
const CLOSING: Asked = { kind: 'unavailable', why: 'the server is letting go of its calls' }

const refusedBy = (command: Command, failure: CallFailure): Asked => {
  const why = callFailureText(`Models ${command}`, failure)
  return failure.kind === 'busy' ? { kind: 'unavailable', why } : { kind: 'refused', why }
}

const said = (command: Command, answer: Answer): Asked =>
  'failure' in answer ? refusedBy(command, answer.failure) : { kind: 'done', value: answer.ok.data }

function askedOf(purpose: CallCommand, { settlement, parts, accounts }: Result): Asked {
  const end = namedCallEnd(settlement.termination)
  if (end.kind === 'failed')
    return { kind: 'refused', why: `the call failed: ${end.cause}: ${end.diagnostic}` }
  if (end.kind === 'interrupted') return { kind: 'refused', why: 'the call was stopped' }
  const account = accounts.findLast(each => each.account !== null)?.account ?? null
  if (purpose === 'generate')
    return { kind: 'done', value: JSON.parse(generationContent(parts, account)) }
  const content = contentOf(purpose, parts)
  if (content === undefined) return UNREADABLE
  const spent = account === null ? {} : { usage: account.usage, cost: account.cost }
  if (isReading(purpose)) {
    const read = readingOf(purpose, content)
    return read === undefined ? UNREADABLE : { kind: 'done', value: { ...read.numbers, ...spent } }
  }
  const value =
    purpose === 'decide'
      ? { answers: JSON.parse(content), ...spent }
      : { reply: content, limit: end.limit, ...spent }
  return { kind: 'done', value }
}

async function within(entry: Held, pause: Pause): Promise<Result | undefined> {
  try {
    return await Promise.race([entry.ended, pause.promise.then(() => undefined)])
  } finally {
    pause.cancel()
  }
}

function heldCalls() {
  const held = new Map<ModelCallId, Held>()

  function hold(call: ModelCallId, of: Pick<Held, 'asker' | 'purpose' | 'kept'>): Held {
    let bring: Held['bring'] = () => {}
    const ended = new Promise<Result | undefined>(resolve => {
      bring = resolve
    })
    const entry = { ...of, ended, bring }
    held.set(call, entry)
    return entry
  }

  function forget(call: ModelCallId): void {
    const entry = held.get(call)
    held.delete(call)
    entry?.kept?.cancel()
    entry?.bring(undefined)
  }

  return { held, hold, forget }
}

/** The commands of Models for callers that are no tool call: the same requests, model choice, admission and accounts. */
// A result is pushed to whoever waits for it here. One nobody waits for is refused, so that Model lets it go and its place in the share is free: after a restart, that is each one.
export function createModelsAsking({ after, keptMs }: ModelsAskingPorts) {
  const { held, hold, forget } = heldCalls()
  let closed = false

  const receiver: ModelResultReceiver<unknown> = {
    async push({ access, delivery }) {
      if (delivery.kind === 'live')
        return fail({ kind: 'invalid', field: 'kind', reason: 'an asker makes no live call' })
      const named = resolveModelInvocationRef(delivery.key.reference, access.tenant)
      if ('failure' in named)
        return fail({ kind: 'invalid', field: 'key', reason: 'it names no Model call' })
      const { call } = named.ok
      if (delivery.kind === 'account') {
        const { dispatch, revision } = delivery.key
        const digest = sha256(`${dispatch}/${revision}`)
        const evidence = { owner: MODELS_ASKER_CONSUMER, record: call, revision: '1', digest }
        return succeed({ key: delivery.key, evidence })
      }
      const waiting = held.get(call)
      if (delivery.kind === 'products' || waiting === undefined) return fail({ kind: 'denied' })
      waiting.bring(delivery)
      return succeed({
        key: delivery.key,
        evidence: askerCompletion(call, delivery.key.result),
      })
    },
  }

  function asker(given: AskerSource, { work, asker: who }: AskerIdentity) {
    const access = { principal: given.principal, tenant: given.tenant }
    const sourceAt = (position: string): ModelsCallSource => ({
      ...given,
      call: position,
      byProgram: true,
      course: undefined,
      session: async () => work,
    })

    function answered(call: ModelCallId, { purpose }: Held, result: Result): Asked {
      forget(call)
      return askedOf(purpose, result)
    }

    async function call(args: ArgumentsOf<CallCommand>, waitMs: number): Promise<Asked> {
      if (closed) return CLOSING
      const purpose = args.command
      const position = `${who}/${randomUUID()}`
      const runtime = given.runtime()
      if (runtime === undefined) return { kind: 'unavailable', why: 'Model is not there now' }
      const request = await requestOf(sourceAt(position), args)
      if ('failure' in request) return refusedBy(purpose, request.failure)
      const ids = modelCallOf(given.tenant, position)
      // Forgotten first: a result that comes from here on is refused, whether or not the call could be stopped.
      const letGo = async () => {
        forget(ids.call)
        const operation = ids.operation('cancel')
        await runtime.calls.cancel({ ...access, call: ids.call, operation }).catch(() => undefined)
      }
      const kept = purpose === 'generate' ? after(keptMs) : null
      const entry = hold(ids.call, { asker: who, purpose, kept })
      const consumer = { owner: MODELS_ASKER_CONSUMER, work, position, purpose }
      const admitted = await runtime.calls
        .admit({
          ...access,
          call: ids.call,
          operation: ids.operation('admit'),
          request: request.ok,
          consumer,
        })
        // It may have been taken: whoever asks again on `unavailable` would pay twice.
        .catch(() => undefined)
      if (admitted === undefined) {
        forget(ids.call)
        return { kind: 'unknown' }
      }
      if ('failure' in admitted) {
        forget(ids.call)
        const { kind } = admitted.failure
        if (kind === 'commit-unknown') return { kind: 'unknown' }
        const why = `Model did not take the call: ${JSON.stringify(admitted.failure)}`
        return { kind: kind === 'unavailable' ? 'unavailable' : 'refused', why }
      }
      if (kept !== null) {
        void kept.promise.then(() => (held.get(ids.call) === entry ? letGo() : undefined))
        return { kind: 'running', call: ids.reference }
      }
      const result = await within(entry, after(waitMs))
      if (result !== undefined) return answered(ids.call, entry, result)
      if (closed) return CLOSING
      await letGo()
      return { kind: 'unavailable', why: `it did not end within ${String(waitMs)} ms` }
    }

    return {
      async ask(command: Command, input: unknown, waitMs: number): Promise<Asked> {
        const read = readModelsParams(command, input)
        if (!read.success) {
          const [first, ...rest] = argumentProblems(read.error.issues, input) ?? []
          return first === undefined
            ? { kind: 'refused', why: `Models ${command} does not take this` }
            : refusedBy(command, { kind: 'invalid', problems: [first, ...rest] })
        }
        const { args } = read
        const source = sourceAt(who)
        switch (args.command) {
          case 'providers':
            return said(command, await listProviders(source))
          case 'search':
            return said(command, await searchModels(source, args.params))
          case 'inspect':
            return said(command, await inspectModel(source, args.params))
          case 'help':
            return { kind: 'refused', why: 'help is for a reader of the tool' }
          case 'chat':
          case 'decide':
          case 'generate':
          case 'embed':
          case 'rerank':
            return call(args, waitMs)
        }
      },
      /** What a generation ended with: once, and only to the asker that made it. */
      async take(text: string, waitMs: number): Promise<Asked> {
        const named = resolveModelInvocationRef(text, given.tenant)
        const entry = 'ok' in named ? held.get(named.ok.call) : undefined
        if ('failure' in named || entry?.asker !== who) return NOT_YOURS
        const result = await within(entry, after(waitMs))
        if (held.get(named.ok.call) !== entry) return closed ? CLOSING : NOT_YOURS
        return result === undefined
          ? { kind: 'running', call: text as ModelInvocationRef }
          : answered(named.ok.call, entry, result)
      },
    }
  }

  return {
    receiver,
    asker,
    close() {
      closed = true
      for (const call of held.keys()) forget(call)
    },
  }
}
