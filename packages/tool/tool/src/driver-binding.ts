import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  ResponseRecord,
  ToolFailure,
  ToolOperationId,
  ToolStartRecord,
} from '@omne-harness/tool-contract'
import type { CallAccess } from '@omne-harness/tool-contract/provider'
import type {
  PreparationRecord,
  ToolLiveExecution,
  ToolRecovery,
  ToolStartLookup,
} from '@omne-harness/tool-contract/provider'
import type { ToolDependencies } from './construction.ts'
import { tenantKey } from './boundary.ts'
import { digestOf as canonicalDigest } from './evidence.ts'
import { refusalIn } from './refusal.ts'

export type Invocation =
  | Readonly<{ kind: 'port-failed'; failure: ToolFailure }>
  | Readonly<{ kind: 'start-refused'; reason: string }>
  | Readonly<{ kind: 'binding-failed' }>
  | Readonly<{ kind: 'binding-unanswered'; failure: ToolFailure }>
  | Readonly<{ kind: 'binding-threw' }>
  | Readonly<{ kind: 'live' }>

function resumeInput(
  recovery: ToolRecovery,
  start: Extract<ToolStartRecord, { kind: 'resume' }>,
): Outcome<Readonly<{ state: string; response: ResponseRecord }>, ToolFailure> {
  const checkpoint = canonicalDigest(start.checkpoint)
  const kept = recovery.checkpointState
  if (kept === null || canonicalDigest(kept.payload) !== checkpoint)
    return fail({ kind: 'invalid', field: 'checkpoint', reason: 'no-kept-state' })
  const wait = recovery.waits.find(
    record => record.phase === 'responding' && canonicalDigest(record.intent.resume) === checkpoint,
  )
  if (wait?.phase !== 'responding')
    return fail({ kind: 'invalid', field: 'checkpoint', reason: 'no-responding-wait' })
  return succeed({ state: kept.state, response: wait.response })
}

const REFUSED = 'the start was refused before it began'
const failedStart = (failure: ToolFailure): Invocation =>
  refusalIn(failure) === null ? { kind: 'binding-unanswered', failure } : { kind: 'binding-failed' }

/** What keeps a run from being handed to its author. A segment after a wait ends by a refusal; a first start is kept, as its exclusion asks the same binding. */
function notHanded(start: ToolStartRecord, failure: ToolFailure): Invocation {
  const refusal = start.kind === 'resume' ? refusalIn(failure) : null
  return refusal === null
    ? { kind: 'port-failed', failure }
    : { kind: 'start-refused', reason: `its author could not take it up (${refusal})` }
}

export function createBindingInvoker<P, B extends ContentBlock, E>(
  { authority, bindings }: Pick<ToolDependencies<P, B, E>, 'authority' | 'bindings'>,
  environmentOf: (
    access: CallAccess<P>,
    recovery: ToolRecovery,
    preparation: PreparationRecord,
  ) => Promise<Outcome<E, ToolFailure>>,
) {
  type OfCall = Pick<CallAccess<P>, 'tenant' | 'call'>
  const lives = new Map<string, Map<ToolOperationId, ToolLiveExecution>>()
  const callKey = (access: OfCall) => JSON.stringify([tenantKey(access.tenant), access.call])
  const liveOf = (access: OfCall, start: ToolStartRecord) =>
    lives.get(callKey(access))?.get(start.operation)
  const keepLive = (access: OfCall, start: ToolStartRecord, live: ToolLiveExecution) => {
    const key = callKey(access)
    const ofCall = lives.get(key) ?? new Map<ToolOperationId, ToolLiveExecution>()
    lives.set(key, ofCall.set(start.operation, live))
  }
  const resolve = (access: CallAccess<P>, { request }: ToolRecovery, { kind }: ToolStartRecord) =>
    bindings.resolve({ ...access, request, ...(kind === 'resume' && { isResuming: true }) })

  const invoke = async (
    step: CallAccess<P>,
    recovery: ToolRecovery,
    start: ToolStartRecord,
  ): Promise<Invocation> => {
    const access = { principal: step.principal, tenant: step.tenant, call: step.call }
    const permit = await authority.prepare({ ...access, start, request: recovery.request })
    if ('failure' in permit) {
      const refusal = refusalIn(permit.failure)
      if (refusal === null) return { kind: 'port-failed', failure: permit.failure }
      const reason = start.kind === 'start' ? REFUSED : `its start was refused (${refusal})`
      return { kind: 'start-refused', reason }
    }
    const binding = await resolve(access, recovery, start)
    if ('failure' in binding) return notHanded(start, binding.failure)
    const preparation = recovery.preparations.at(-1)
    if (preparation === undefined)
      return notHanded(start, { kind: 'invalid', field: 'call', reason: 'no-preparation' })
    const environment = await environmentOf(step, recovery, preparation)
    if ('failure' in environment) return { kind: 'port-failed', failure: environment.failure }
    const bound = binding.ok
    if (start.kind === 'resume' && bound.kind !== 'checkpointed')
      return notHanded(start, { kind: 'invalid', field: 'binding', reason: 'not-checkpointed' })
    const resumed = start.kind === 'resume' ? resumeInput(recovery, start) : null
    if (resumed !== null && 'failure' in resumed) return notHanded(start, resumed.failure)
    try {
      const input = { ...access, permit: permit.ok, request: recovery.request }
      const live =
        start.kind === 'start'
          ? await bound.start({ ...input, start }, environment.ok)
          : bound.kind === 'checkpointed' && resumed !== null
            ? await bound.resume({ ...input, start, ...resumed.ok }, environment.ok)
            : null
      if (live === null) return { kind: 'binding-failed' }
      if ('failure' in live) return failedStart(live.failure)
      keepLive(step, start, live.ok)
      return { kind: 'live' }
    } catch {
      return { kind: 'binding-threw' }
    }
  }

  const inspectBinding = async (
    step: CallAccess<P>,
    recovery: ToolRecovery,
    start: ToolStartRecord,
  ): Promise<Outcome<ToolStartLookup, ToolFailure>> => {
    const access = { principal: step.principal, tenant: step.tenant, call: step.call }
    const binding = await resolve(access, recovery, start)
    if ('failure' in binding) return binding
    const found = await binding.ok.inspectStart({ ...access, start })
    if ('ok' in found && found.ok.kind === 'live') keepLive(step, start, found.ok.execution)
    return found
  }

  return {
    invoke,
    inspect: inspectBinding,
    live: liveOf,
    recover: (access: CallAccess<P>, start: ToolStartRecord) =>
      bindings.recover({ ...access, start }),
    hasLive: (access: CallAccess<P>, start: ToolStartRecord) => liveOf(access, start) !== undefined,
    forget: ({ tenant, call }: CallAccess<P>): void => {
      lives.delete(callKey({ tenant, call }))
      bindings.forget({ tenant, call })
    },
  }
}
