import { createHash, randomUUID } from 'node:crypto'
import {
  askedDispatches,
  decodeModelInvocationRef,
  namedCallEnd,
  type ConsumerRef,
  type DurableEvidence,
  type ModelCallId,
  type ModelInvocationRef,
  type ResultPart,
  type ResultVersion,
  type Settlement,
} from '@omne-harness/model-contract'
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
import { inspectModel, listProviders, searchModels, type Answer } from './queries.ts'

/** The consumer owner of a Model call made outside a Models tool call: its asker waits for it and nothing delivers it later. */
export const MODELS_ASKER_CONSUMER = `${OWNER}/asker`

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')
const MAX_PAGES = 64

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
  evidence: Readonly<{ kind: string; completion?: DurableEvidence }>
}>

export function verifyAskerHandoff(given: Handoff): DurableEvidence | null {
  const { completion, kind } = given.evidence
  if (given.consumer.owner !== MODELS_ASKER_CONSUMER || kind !== 'processed') return null
  const expected = askerCompletion(given.call, given.result)
  return JSON.stringify(completion) === JSON.stringify(expected) ? expected : null
}

/** `running`: the call goes on, and `take` with its reference gives what it ends with. */
export type Asked =
  | Readonly<{ kind: 'done'; value: unknown }>
  | Readonly<{ kind: 'running'; call: string }>
  | Readonly<{ kind: 'refused'; why: string }>
  | Readonly<{ kind: 'unavailable'; why: string }>
  | Readonly<{ kind: 'unknown' }>

export type ModelsAskerPorts = Readonly<{
  source: Omit<ModelsCallSource, 'call' | 'byProgram' | 'course' | 'session'>
  /** The work the calls count toward, such as a session. */
  work: string
  /** Who asks, as it goes into the position of each call: `take` gives a call only to the asker that made it. */
  asker: string
  now(): number
  wait(ms: number): Promise<void>
  pollMs: number
}>

type Command = 'providers' | 'search' | 'inspect' | CallCommand

const refusedBy = (command: Command, failure: CallFailure): Asked => {
  const why = callFailureText(`Models ${command}`, failure)
  return failure.kind === 'busy' ? { kind: 'unavailable', why } : { kind: 'refused', why }
}

/** The commands of Models for a caller that is no tool call: the same requests, model choice, admission and accounts, and the caller itself waits. */
export function createModelsAsker(ports: ModelsAskerPorts) {
  const { principal, tenant } = ports.source
  const access = { principal, tenant }
  const sourceAt = (position: string): ModelsCallSource => ({
    ...ports.source,
    call: position,
    byProgram: true,
    course: undefined,
    session: async () => ports.work,
  })

  async function settled(
    reference: ModelInvocationRef,
    until: number,
  ): Promise<Settlement | 'open' | null> {
    for (;;) {
      const known = await ports.source.runtime()?.calls.inspect({ ...access, reference })
      if (known === undefined || 'failure' in known || known.ok.kind === 'not-accepted') return null
      if (known.ok.state.phase === 'settled') return known.ok.state.settlement
      if (ports.now() >= until) return 'open'
      await ports.wait(ports.pollMs)
    }
  }

  type Ids = ReturnType<typeof modelCallOf>

  async function partsOf(ids: Ids, settlement: Settlement): Promise<ResultPart[] | null> {
    const consumption = ports.source.runtime()?.consumption
    const opened = await consumption?.beginRead({
      ...access,
      reference: ids.reference,
      operation: ids.operation('read'),
      result: settlement.version,
    })
    if (consumption === undefined || opened === undefined) return null
    if ('failure' in opened || opened.ok.kind === 'acknowledged') return null
    const { read } = opened.ok
    const scope = { ...access, call: ids.call }
    const parts: ResultPart[] = []
    try {
      let state = opened.ok.value
      for (let pages = 0; state.kind === 'reading' && pages < MAX_PAGES; pages += 1) {
        parts.push(...state.page.parts)
        if (state.page.next === null) return parts
        const next = await consumption.readNext({ ...scope, read, after: state.page.next })
        if ('failure' in next) return null
        state = next.ok
      }
      return null
    } finally {
      await consumption.closeRead({ ...scope, read })
    }
  }

  async function accountOf(ids: Ids) {
    const read = await ports.source.runtime()?.calls.dispatches({ ...access, call: ids.call })
    if (read === undefined || 'failure' in read) return null
    return askedDispatches(read.ok).findLast(record => record.account !== null)?.account ?? null
  }

  async function ended(purpose: CallCommand, ids: Ids, settlement: Settlement): Promise<Asked> {
    const end = namedCallEnd(settlement.termination)
    const parts = end.kind === 'completed' ? await partsOf(ids, settlement) : null
    const account = end.kind === 'completed' ? await accountOf(ids) : null
    await ports.source.runtime()?.consumption.acknowledge({
      ...access,
      call: ids.call,
      operation: ids.operation('acknowledge'),
      result: settlement.version,
      evidence: { kind: 'processed', completion: askerCompletion(ids.call, settlement.version) },
    })
    if (end.kind === 'failed')
      return { kind: 'refused', why: `the call failed: ${end.cause}: ${end.diagnostic}` }
    if (end.kind === 'interrupted') return { kind: 'refused', why: 'the call was stopped' }
    if (parts === null) return { kind: 'unavailable', why: 'what the call gave cannot be read' }
    if (purpose === 'generate')
      return { kind: 'done', value: JSON.parse(generationContent(parts, account)) }
    const content = contentOf(purpose, parts)
    if (content === undefined) return { kind: 'refused', why: 'the answers cannot be read' }
    const spent = account === null ? {} : { usage: account.usage, cost: account.cost }
    return {
      kind: 'done',
      value:
        purpose === 'decide'
          ? { answers: JSON.parse(content), ...spent }
          : { reply: content, limit: end.limit, ...spent },
    }
  }

  async function call(args: ArgumentsOf<CallCommand>, waitMs: number): Promise<Asked> {
    const until = ports.now() + waitMs
    const position = `${ports.asker}/${randomUUID()}`
    const runtime = ports.source.runtime()
    if (runtime === undefined) return { kind: 'unavailable', why: 'Model is not there now' }
    const request = await requestOf(sourceAt(position), args)
    if ('failure' in request) return refusedBy(args.command, request.failure)
    const ids = modelCallOf(tenant, position)
    const admitted = await runtime.calls.admit({
      ...access,
      call: ids.call,
      operation: ids.operation('admit'),
      request: request.ok,
      consumer: {
        owner: MODELS_ASKER_CONSUMER,
        work: ports.work,
        position,
        purpose: args.command,
      },
    })
    if ('failure' in admitted) {
      const { kind } = admitted.failure
      if (kind === 'commit-unknown') return { kind: 'unknown' }
      const why = `Model did not take the call: ${JSON.stringify(admitted.failure)}`
      return { kind: kind === 'unavailable' ? 'unavailable' : 'refused', why }
    }
    const settlement = await settled(ids.reference, until)
    if (settlement === null) return { kind: 'unknown' }
    if (settlement === 'open') return { kind: 'running', call: ids.reference }
    return ended(args.command, ids, settlement)
  }

  const said = (command: Command, answer: Answer): Asked =>
    'failure' in answer
      ? refusedBy(command, answer.failure)
      : { kind: 'done', value: answer.ok.data }

  return {
    async ask(command: Command, given: unknown, waitMs: number): Promise<Asked> {
      const read = readModelsParams(command, given)
      if (!read.success) {
        const [first, ...rest] = argumentProblems(read.error.issues, given) ?? []
        const problems = first === undefined ? undefined : ([first, ...rest] as const)
        return problems === undefined
          ? { kind: 'refused', why: `Models ${command} does not take this` }
          : refusedBy(command, { kind: 'invalid', problems })
      }
      const args = read.args
      const source = sourceAt(ports.asker)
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
          return call(args, waitMs)
      }
    },
    /** What a call that went on ended with: once, and only to the asker that made it. */
    async take(text: string, waitMs: number): Promise<Asked> {
      const decoded = decodeModelInvocationRef(text)
      if ('failure' in decoded) return { kind: 'refused', why: 'this names no call' }
      const known = await ports.source.runtime()?.calls.inspect({ ...access, reference: decoded.ok })
      if (known === undefined || 'failure' in known)
        return { kind: 'unavailable', why: 'the call cannot be read now' }
      const consumer = known.ok.kind === 'found' ? known.ok.state.consumer : undefined
      if (
        consumer?.owner !== MODELS_ASKER_CONSUMER ||
        !consumer.position.startsWith(`${ports.asker}/`)
      )
        return { kind: 'refused', why: 'this is no call you made' }
      const settlement = await settled(decoded.ok, ports.now() + waitMs)
      if (settlement === null) return { kind: 'unknown' }
      if (settlement === 'open') return { kind: 'running', call: text }
      return ended(consumer.purpose as CallCommand, modelCallOf(tenant, consumer.position), settlement)
    },
  }
}
