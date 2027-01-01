import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolFailure } from '@omne-harness/tool-contract'
import type {
  CallAccess,
  PreparationProgress,
  PreparationRecord,
  ToolRecovery,
  ToolTask,
} from '@omne-harness/tool-contract/provider'
import type { ToolDependencies } from './construction.ts'
import { checkedPreparationProgress, matchEnvironmentAdoption } from './environment-adoption.ts'
import { refusalIn } from './refusal.ts'

type Reconnection<E> =
  | Readonly<{ kind: 'at-hand'; environment: E }>
  | Readonly<{ kind: 'lost'; diagnostic: string }>
  | Readonly<{ kind: 'not-prepared'; progress: string }>

export function createPreparedEnvironments<P, B extends ContentBlock, E>(
  environments: ToolDependencies<P, B, E>['environments'],
  keyOf: (access: CallAccess<P>) => string,
) {
  const prepared = new Map<string, E>()
  const reconnect = async (
    access: CallAccess<P>,
    recovery: ToolRecovery,
    preparation: PreparationRecord,
  ): Promise<Outcome<Reconnection<E>, ToolFailure>> => {
    const matching = matchEnvironmentAdoption(environments, preparation.adoption)
    if ('failure' in matching) return matching
    const kept = prepared.get(keyOf(access))
    if (kept !== undefined) return succeed({ kind: 'at-hand', environment: kept })
    const read = await environments.inspectPreparation({
      principal: access.principal,
      tenant: access.tenant,
      call: access.call,
      preparation,
      request: recovery.request,
    })
    if ('failure' in read) return read
    if (read.ok.kind === 'lost') return succeed({ kind: 'lost', diagnostic: read.ok.diagnostic })
    const checked = checkedPreparationProgress(read.ok, preparation)
    if ('failure' in checked) return checked
    if (checked.ok.kind !== 'prepared')
      return succeed({ kind: 'not-prepared', progress: read.ok.kind })
    prepared.set(keyOf(access), checked.ok.environment.value)
    return succeed({ kind: 'at-hand', environment: checked.ok.environment.value })
  }

  return {
    reconnect,
    keep: (access: CallAccess<P>, environment: E): void =>
      void prepared.set(keyOf(access), environment),
    forget: (access: CallAccess<P>): void => void prepared.delete(keyOf(access)),
    async of(
      access: CallAccess<P>,
      recovery: ToolRecovery,
      preparation: PreparationRecord,
    ): Promise<Outcome<E, ToolFailure>> {
      const found = await reconnect(access, recovery, preparation)
      if ('failure' in found) return found
      if (found.ok.kind === 'at-hand') return succeed(found.ok.environment)
      return fail({
        kind: 'unavailable',
        dependency: 'tool-environment',
        diagnostic: `the prepared environment cannot be reconnected: ${
          found.ok.kind === 'lost' ? 'lost' : found.ok.progress
        }`,
      })
    },
  }
}

type Refused = Readonly<{ kind: 'refused'; reason: string }>

/** A provider that refuses a preparation by failing it says what one that answers `rejected` says. What it answers amiss is no refusal: it may hold an environment. */
function refusedOr(read: Readonly<{ failure: ToolFailure }>): Outcome<Refused, ToolFailure> {
  const reason = refusalIn(read.failure)
  return reason === null ? read : succeed({ kind: 'refused', reason })
}

const ANSWERED: ReadonlySet<string> = new Set([
  'prepared',
  'excluded',
  'refused',
  'rejected',
  'lost',
])

/** Asks for the environment of a preparation: once to prepare it, and from then on what became of it. */
export function createEnvironmentAsking<P, B extends ContentBlock, E>(
  environments: ToolDependencies<P, B, E>['environments'],
  keyOf: (access: CallAccess<P>) => string,
) {
  type Asked = Outcome<PreparationProgress<E> | Refused, ToolFailure>
  type Request = Parameters<typeof environments.prepare>[0]
  const asked = new Set<string>()

  const adopted = async (
    request: Request,
    read: Outcome<PreparationProgress<E>, ToolFailure>,
    signal: AbortSignal,
  ): Promise<Asked> => {
    if ('failure' in read) return refusedOr(read)
    const checked = checkedPreparationProgress(read.ok, request.preparation)
    if ('failure' in checked || checked.ok.kind !== 'allocated' || signal.aborted) return checked
    const current = matchEnvironmentAdoption(environments, request.preparation.adoption)
    if ('failure' in current) return current
    const first = await environments.prepare(request)
    return 'failure' in first
      ? refusedOr(first)
      : checkedPreparationProgress(first.ok, request.preparation)
  }

  return async (
    { principal, tenant, call, signal }: CallAccess<P> & Readonly<{ signal: AbortSignal }>,
    { request: fixed }: ToolRecovery,
    { preparation }: Extract<ToolTask, { kind: 'prepare' }>,
  ): Promise<Asked> => {
    const matching = matchEnvironmentAdoption(environments, preparation.adoption)
    if ('failure' in matching) return matching
    const request = { principal, tenant, call, preparation, request: fixed }
    const key = `${keyOf(request)}\u0000${preparation.operation}`
    const read = await (asked.has(key)
      ? environments.inspectPreparation(request)
      : environments.prepare(request))
    if ('ok' in read) asked.add(key)
    const progress = await adopted(request, read, signal)
    if ('ok' in progress && ANSWERED.has(progress.ok.kind)) asked.delete(key)
    return progress
  }
}
