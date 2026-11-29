import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {
  Failure,
  LoopData,
  LoopProgramOutcome,
  LoopPrograms,
} from '@omne-harness/agent-contract'
import { LoopProgramsService } from '@omne-harness/agent-cordis-contract/cordis'
import {
  acquisitionRef,
  originRef,
  type EnvironmentRequirement,
  type FacilityGuard,
  type ProgramOutcome,
  type ResourceLedger,
} from '@omne-harness/execution-environment-contract'
import {
  executionEnvironmentKey,
  executionScopeBindingKey,
} from '@omne-harness/execution-environment-cordis-contract/cordis'
import { defaultProgramCeilings } from '@omne-harness/execution-environment-program'
import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import { storageKey, tenantDomainLookupKey } from '@omne-harness/sql-contract/cordis'
import { currentScope, sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { runOfExecution } from '../session-adapters/run-of-execution.ts'

export const PROGRAMS_OWNER = 'agent-loop-programs'

const unavailable = (diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner: PROGRAMS_OWNER,
  diagnostic,
})

function jsonOf(value: LoopData): JsonValue {
  if (value === null) return { kind: 'null' }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'number') return { kind: 'number', lexeme: JSON.stringify(value) }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(jsonOf) }
  return {
    kind: 'object',
    entries: Object.entries(value).map(([key, item]) => ({ key, value: jsonOf(item) })),
  }
}

function dataOf(value: JsonValue): LoopData {
  switch (value.kind) {
    case 'null':
      return null
    case 'boolean':
    case 'string':
      return value.value
    case 'number':
      return Number(value.lexeme)
    case 'array':
      return value.items.map(dataOf)
    case 'object':
      return Object.fromEntries(value.entries.map(entry => [entry.key, dataOf(entry.value)]))
  }
}

/** How a run of the facility ended, as the loop engine reads a decider's end. */
function outcomeOf(outcome: ProgramOutcome): LoopProgramOutcome {
  switch (outcome.kind) {
    case 'returned':
      return { kind: 'returned', value: outcome.value === undefined ? null : dataOf(outcome.value) }
    case 'threw':
      return { kind: 'threw', name: outcome.name, message: outcome.message }
    case 'syntax':
      return { kind: 'threw', name: 'SyntaxError', message: outcome.message }
    case 'invalid-output':
      return { kind: 'threw', name: 'InvalidOutput', message: `not JSON at ${outcome.path}` }
    case 'exceeded':
      return { kind: 'stopped', reason: `the ${outcome.limit} limit was exceeded` }
    case 'aborted':
      return { kind: 'stopped', reason: 'aborted' }
  }
}

// A decider runs in a stateless sandbox of its own: nothing outlives the run, so nothing is kept.
function ledgerOf(closing: AbortSignal): ResourceLedger {
  const open = async () => (closing.aborted ? ('closed' as const) : ('confirmed' as const))
  return {
    closed: closing,
    plan: async () => (closing.aborted ? 'closed' : 'recorded'),
    permit: open,
    adopt: open,
    stopped: async () => 'recorded',
  }
}

/** Agent's program runs: each run of a decider takes a lease of the restricted domain in the session's scope. */
export class LoopProgramsImpl extends LoopProgramsService<unknown> {
  readonly run: LoopPrograms<unknown>['run']
  constructor(ctx: Context) {
    super(ctx)
    const readWork = sessionWorkReaderOf(ctx)
    const maintained = () =>
      ctx.intercept(sessionKey, { caller: 'maintainer' }).get(sessionKey, false)?.work
    this.run = async input => {
      const { principal, tenant, execution } = input
      const access = { principal, tenant }
      const environment = ctx
        .intercept(executionEnvironmentKey, { caller: 'integrator' })
        .get(executionEnvironmentKey)
      if (environment === undefined)
        return fail(unavailable('the execution environment is not assembled'))
      const located = await runOfExecution(
        {
          storage: ctx.get(storageKey, false) ?? undefined,
          tenantDomainLookup: ctx.get(tenantDomainLookupKey, false) ?? undefined,
          readWork: session => maintained()?.readWork({ principal, tenant, session }),
        },
        { tenant, execution, action: 'run-loop', owner: PROGRAMS_OWNER },
      )
      if ('failure' in located) return located
      const scope = await currentScope(
        { readWork, scopeBinding: () => ctx.get(executionScopeBindingKey) },
        tenant,
        principal,
        located.ok.session,
      )
      if ('failure' in scope) return scope
      const key = `${execution}/loop-run/${randomUUID()}`
      const origin = originRef(key)
      const requirement: EnvironmentRequirement = {
        allowedBindings: [{ kind: 'stateless_sandbox', scope: scope.ok, origin }],
        facilities: ['program'],
        isolation: ['restricted-js', 'network-none'],
      }
      const placement = await environment.resolvePlacement(access, { scope: scope.ok, requirement })
      if (placement.kind !== 'placement')
        return fail(unavailable(`no placement runs a program (${placement.kind})`))
      const closing = new AbortController()
      const guard: FacilityGuard<unknown> = {
        authorize: async (facility, operation, request) =>
          facility === 'program' && operation === 'run' && request.origin === origin
            ? 'authorized'
            : 'notAuthorized',
      }
      const acquired = await environment.acquire(access, {
        acquisition: acquisitionRef(key),
        origin,
        scope: scope.ok,
        placement,
        ledger: ledgerOf(closing.signal),
        guard,
      })
      if (acquired.kind !== 'acquired')
        return fail(unavailable(`the restricted domain was not acquired (${acquired.kind})`))
      const { lease } = acquired
      const release = () => {
        closing.abort()
        void lease.release().catch(() => undefined)
      }
      const facility = lease.facility('program')
      const started = await facility?.run({
        requestId: `${key}/run`,
        access,
        origin,
        binding: lease.placement.binding,
        source: input.source,
        input: { kind: 'null' },
        entries: input.entries,
        failures: [],
        limits: defaultProgramCeilings,
        deterministic: { startedAt: input.startedAt, seed: input.seed },
        onCall: call =>
          input.onCall({
            ordinal: call.ordinal,
            entry: call.entry,
            argument: dataOf(call.argument),
          }),
        onIdle: issued => input.onIdle(issued),
      })
      if (started?.kind !== 'done') {
        release()
        return fail(unavailable(`the program did not start (${started?.kind ?? 'no facility'})`))
      }
      const program = started.value
      const outcome = program.outcome.then(outcomeOf)
      void outcome.finally(release)
      return succeed({
        outcome,
        answer: (ordinal, value) =>
          void program.answer(ordinal, { kind: 'value', value: jsonOf(value) }),
        abort: () => program.abort(),
      })
    }
  }
}
