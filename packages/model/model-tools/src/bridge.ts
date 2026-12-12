import type { Outcome } from '@omne-harness/operation-result'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  askedDispatches,
  decodeModelInvocationRef,
  namedCallEnd,
  type CallState,
  type ModelInvocationRef,
  type ModelRuntime,
  type ResultPart,
  type Settlement,
} from '@omne-harness/model-contract'
import type {
  DurableEvidence,
  Reply,
  ToolFailure,
  ToolWaitId,
  WaitRecord,
} from '@omne-harness/tool-contract'
import type {
  CallAccess,
  ToolDecisionBridge,
  ToolRecovery,
} from '@omne-harness/tool-contract/provider'
import { callWait, callWaitAnswer, digestOf, readCallWaitRequest } from './contract.ts'
import { modelCallOf } from './identities.ts'
import { contentOf, generationContent } from './outcome.ts'
import { OWNER } from './protocol.ts'

type Access = CallAccess<unknown>
type Facts = Pick<ToolRecovery, 'waits' | 'waitRequest' | 'tasks'>
type Bridge = ToolDecisionBridge<unknown>
type Model = Pick<ModelRuntime<unknown>, 'calls' | 'consumption'>

export type CallBridgeInput = Readonly<{
  recoveryOf: (access: Access) => Reply<Facts>
  /** Asked for on every use: absent while Model is away. */
  model: () => Model | undefined
}>

const MAX_PAGES = 64
const invalid = (field: string, reason: string): Outcome<never, ToolFailure> =>
  fail({ kind: 'invalid', field, reason })
const unavailable = (diagnostic: string): Outcome<never, ToolFailure> =>
  fail({ kind: 'unavailable', dependency: OWNER, diagnostic })

const evidence = (record: string, parts: readonly string[]): DurableEvidence => ({
  owner: OWNER,
  record,
  revision: '1',
  digest: digestOf(parts),
})

/** Whether a wait of a call is a Model call wait: its request contract is the contract of this member. */
export function isCallWait(record: WaitRecord): boolean {
  return record.intent.schemas.contract.digest === callWait.adoption.digest
}

function referenceOf(facts: Facts, wait: ToolWaitId): Outcome<string, ToolFailure> {
  const record = facts.waits.find(item => item.intent.wait === wait)
  if (record === undefined || !isCallWait(record))
    return invalid('wait', 'the wait is not a Model call wait')
  const kept = facts.waitRequest
  if (kept === null || kept.wait !== wait) return invalid('request', 'the wait request is not kept')
  const reference = readCallWaitRequest(kept.request)
  return reference === null
    ? invalid('request', 'the kept request names no Model call')
    : succeed(reference)
}

type Waited = Readonly<{
  model: Model
  reference: ModelInvocationRef
  text: string
  state: CallState
}>

/** The Model call a wait of this call waits for, as Model knows it now. */
async function waited(
  input: CallBridgeInput,
  access: Access,
  wait: ToolWaitId,
): Promise<Outcome<Waited, ToolFailure>> {
  const facts = await input.recoveryOf(access)
  if ('failure' in facts) return facts
  const text = referenceOf(facts.ok, wait)
  if ('failure' in text) return text
  const decoded = decodeModelInvocationRef(text.ok)
  if ('failure' in decoded) return invalid('request', 'the kept request names no Model call')
  const model = input.model()
  if (model === undefined) return unavailable('Model is not here')
  const known = await model.calls
    .inspect({ principal: access.principal, tenant: access.tenant, reference: decoded.ok })
    .catch(() => undefined)
  if (known === undefined || 'failure' in known) return unavailable('the Model call cannot be read')
  if (known.ok.kind !== 'found')
    return invalid('request', 'the Model call of the wait was not accepted')
  return known.ok.state.consumer.position === access.call
    ? succeed({ model, reference: decoded.ok, text: text.ok, state: known.ok.state })
    : invalid('request', 'the Model call of the wait is not of this call')
}

const registration = (access: Access, wait: ToolWaitId, reference: string) =>
  evidence(`call-wait/${digestOf([reference])}`, [reference, access.call, wait])

/** The outcome is there from the commit that settled the call, and does not change after it. */
const decided = (reference: string, state: CallState) =>
  state.phase === 'settled'
    ? evidence(`call-outcome/${digestOf([reference])}`, [reference, state.settlement.version])
    : null

const closing = (access: Access, wait: ToolWaitId, terminal: DurableEvidence, cause: string) =>
  evidence(`call-wait-closed/${digestOf([access.call, wait])}`, [
    access.call,
    wait,
    terminal.digest,
    cause,
  ])

async function accountOf(access: Access, found: Waited) {
  const read = await found.model.calls
    .dispatches({ principal: access.principal, tenant: access.tenant, call: found.state.call })
    .catch(() => undefined)
  if (read === undefined || 'failure' in read) return null
  return askedDispatches(read.ok).findLast(record => record.account !== null)?.account ?? null
}

async function readContent(access: Access, found: Waited, settlement: Settlement) {
  const { model, reference, state } = found
  const opened = await model.consumption
    .beginRead({
      principal: access.principal,
      tenant: access.tenant,
      reference,
      operation: modelCallOf(access.tenant, access.call).operation('read'),
      result: settlement.version,
    })
    .catch(() => undefined)
  if (opened === undefined || 'failure' in opened || opened.ok.kind === 'acknowledged')
    return undefined
  const lease = opened.ok.read
  const parts: ResultPart[] = []
  const scope = { principal: access.principal, tenant: access.tenant, call: state.call }
  try {
    let read = opened.ok.value
    for (let pages = 0; read.kind === 'reading' && pages < MAX_PAGES; pages += 1) {
      parts.push(...read.page.parts)
      if (read.page.next === null) break
      const next = await model.consumption.readNext({
        ...scope,
        read: lease,
        after: read.page.next,
      })
      if ('failure' in next) return undefined
      read = next.ok
    }
  } finally {
    await model.consumption.closeRead({ ...scope, read: lease }).catch(() => undefined)
  }
  return state.consumer.purpose === 'generate'
    ? generationContent(parts, await accountOf(access, found))
    : contentOf(state.consumer.purpose, parts)
}

async function answerOf(access: Access, found: Waited, settlement: Settlement) {
  const end = namedCallEnd(settlement.termination)
  const unended = { call: found.text, result: settlement.version, limit: false, content: null }
  if (end.kind === 'failed') {
    const { cause, diagnostic } = end
    return callWaitAnswer({ ...unended, outcome: 'failed', fault: { cause, diagnostic } }).value
  }
  if (end.kind === 'interrupted')
    return callWaitAnswer({ ...unended, outcome: 'interrupted', fault: null }).value
  const base = { call: found.text, result: settlement.version, limit: end.limit }
  const content = await readContent(access, found, settlement)
  if (content === undefined) return undefined
  return callWaitAnswer({ ...base, outcome: 'completed', content, fault: null }).value
}

// Tool keeps no request once the call ended: the Model call to stop is derived from the tool call.
async function cancel(input: CallBridgeInput, access: Access, wait: ToolWaitId) {
  const facts = await input.recoveryOf(access)
  if ('failure' in facts) return unavailable('the call cannot be read')
  const record = facts.ok.waits.find(item => item.intent.wait === wait)
  if (record === undefined || !isCallWait(record)) return null
  const model = input.model()
  if (model === undefined) return unavailable('Model is not here')
  const { call, operation } = modelCallOf(access.tenant, access.call)
  const asked = await model.calls
    .cancel({
      principal: access.principal,
      tenant: access.tenant,
      call,
      operation: operation('cancel'),
    })
    .catch(() => undefined)
  return asked === undefined || ('failure' in asked && asked.failure.kind === 'unavailable')
    ? unavailable('Model did not take the stop')
    : null
}

type OperationRequest = Parameters<Bridge['inspectOperation']>[0]

/** Rebuilds the receipt of a wait duty from what Tool keeps: the same duty always gives the same one. */
async function operationOutcome(input: CallBridgeInput, request: OperationRequest) {
  const { operation } = request
  const unknown = (diagnostic: string) => ({ kind: 'unknown' as const, operation, diagnostic })
  const facts = await input.recoveryOf(request)
  if ('failure' in facts) return unknown(`the call cannot be read: ${facts.failure.kind}`)
  const task = facts.ok.tasks.find(
    item => item.kind === 'wait-registration' && item.operation === operation,
  )
  if (task?.kind !== 'wait-registration')
    return unknown('no wait duty of the call has the operation')
  if (task.action === 'ensure') {
    const reference = referenceOf(facts.ok, task.wait)
    if ('failure' in reference)
      return unknown(`the registration cannot be rebuilt: ${reference.failure.kind}`)
    const receipt = registration(request, task.wait, reference.ok)
    return { kind: 'committed' as const, operation, receipt }
  }
  const closed = facts.ok.waits.find(record => record.intent.wait === task.wait)
  if (closed?.phase !== 'closed' || closed.cause === 'continued')
    return unknown('the wait of the closing is not closed by a control or a terminal')
  const receipt = closing(request, task.wait, task.evidence, closed.cause)
  return { kind: 'committed' as const, operation, receipt }
}

export function createCallBridge(input: CallBridgeInput): Bridge {
  return {
    ensure: async request => {
      const found = await waited(input, request, request.wait)
      return 'failure' in found
        ? found
        : succeed(registration(request, request.wait, found.ok.text))
    },
    inspect: async request => {
      const found = await waited(input, request, request.wait)
      if ('failure' in found) return found
      return succeed({
        registration: registration(request, request.wait, found.ok.text),
        decision: decided(found.ok.text, found.ok.state),
      })
    },
    resolve: async request => {
      const found = await waited(input, request, request.wait)
      if ('failure' in found) return found
      const { state, text } = found.ok
      const expected = decided(text, state)
      if (expected?.digest !== request.decision.digest || state.phase !== 'settled')
        return invalid('decision', 'the decision is not the outcome of the Model call of the wait')
      const value = await answerOf(request, found.ok, state.settlement)
      return value === undefined
        ? unavailable('the result of the Model call cannot be read now')
        : succeed({ kind: 'answer', value })
    },
    invalidate: async request =>
      (await cancel(input, request, request.wait)) ??
      succeed(closing(request, request.wait, request.terminal, request.cause)),
    inspectOperation: async request => succeed(await operationOutcome(input, request)),
  }
}
