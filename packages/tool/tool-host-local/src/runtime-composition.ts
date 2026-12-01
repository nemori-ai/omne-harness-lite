import type { Context } from '@deepseek-ai/cordis'
import type { RecoveryAccess } from '@omne-harness/execution-environment-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  canonicalDigest,
  isTenantShape,
  type ToolConfiguration,
  type ToolControlSubjects,
  type ToolDependencies,
  type ToolGrantVerifier,
  type ToolLedgerPorts,
  type ToolLedgerStore,
} from '@omne-harness/tool'
import type { ToolCatalog } from '@omne-harness/tool-contract'
import {
  defaultResultPolicy,
  type ToolBindings,
  type ToolEnvironment,
  type ToolInstanceHost,
  type ToolMessageContentBlock,
  type ToolClock,
  type ToolForwardSource,
  type ToolForwardBinding,
  type ToolProgramSource,
  type CallAccess,
  type ToolDecisionBridge,
} from '@omne-harness/tool-contract/provider'
import type { ToolEnvironmentValue } from './author-environment.ts'
import type { CallAdmission, LostContact } from './call-liveness.ts'
import type {
  LocalExecutionEnvironmentInput,
  LocalEnvironmentPlanInput,
} from './execution-environment.ts'
import type { LocalInstanceInput } from './instance-host.ts'
import { createLocalOperationIdentities, type LocalInvocationSource } from './invocation-source.ts'
import type { ToolHostAccess } from './ledger-guards.ts'
import type { LocalStartCoordinatorInput } from './start-coordinator.ts'
import type { RuntimeRecords } from './runtime-records.ts'
import { createAbsentToolPorts } from './absent-ports.ts'
import type { LocalToolControlSubjectsInput } from './control-subject-adapter.ts'

type Bindings = ToolBindings<unknown, ToolEnvironmentValue>
export type RuntimeEnvironment = ToolEnvironment<unknown, ToolEnvironmentValue>
export type LocalToolRuntimeInput = Readonly<{
  store: ToolLedgerStore
  bodies: NonNullable<ToolLedgerPorts<unknown>['bodies']>
  content: ToolLedgerPorts<unknown>['content']
  bodySchemas?: ToolLedgerPorts<unknown>['bodySchemas']
  sources: LocalInvocationSource<unknown, ToolMessageContentBlock>
  access: ToolHostAccess<unknown>
  subjects: RuntimeSourceRecovery
  grants: ReadonlyMap<string, ToolGrantVerifier<unknown>>
  guardsOf: LocalStartCoordinatorInput<unknown>['guardsOf']
  permitRequirements: NonNullable<LocalStartCoordinatorInput<unknown>['permitRequirements']>
  clock: ToolClock
  configuration: ToolConfiguration
  bindings(): Bindings | undefined
  catalog(): ToolCatalog<unknown> | undefined
  decisions?(): ToolDecisionBridge<unknown> | undefined
  environment: Readonly<{
    adoption: LocalExecutionEnvironmentInput<unknown>['adoption']
    plan: Omit<LocalEnvironmentPlanInput<unknown>, 'execution' | 'access'>
    naming: LocalExecutionEnvironmentInput<unknown>['naming']
    cleanup: LocalExecutionEnvironmentInput<unknown>['cleanup']
  }>
  capacity: number
  observersPerCall: number
  observerQueueFrames: number
  observerResidenceMs: number
  recoveryRescanMs?: number
  lostContact?: LostContact
  recoveryAccess?: RecoveryAccess
}>

export type RuntimeCompositionInput = LocalToolRuntimeInput &
  Readonly<{
    controlSubjects: ToolControlSubjects<unknown>
    resolveAccess: LocalInstanceInput<unknown>['resolveAccess']
  }>

export type RuntimeCallPurpose = 'execute' | 'body-recovery'

export const runtimeUnavailable = (dependency: string) =>
  Promise.resolve(
    fail({
      kind: 'unavailable' as const,
      dependency,
      diagnostic: 'The current stage provider is absent or retired.',
    }),
  )

export function waitRuntime<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T | null> {
  if (signal.aborted) return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    const stop = () => resolve(null)
    const finish = () => signal.removeEventListener('abort', stop)
    signal.addEventListener('abort', stop, { once: true })
    let pending: Promise<T>
    try {
      pending = work()
    } catch (error) {
      finish()
      reject(error)
      return
    }
    void pending.then(
      value => {
        finish()
        resolve(value)
      },
      error => {
        finish()
        reject(error)
      },
    )
    if (signal.aborted) stop()
  })
}

export type RuntimeStages = Readonly<{
  bindings: Bindings
  environments: RuntimeEnvironment
  catalog: ToolCatalog<unknown>
}>

export function createRuntimeStages(
  input: LocalToolRuntimeInput,
  environment: () => RuntimeEnvironment | null,
): RuntimeStages {
  return {
    bindings: {
      inspect: request => input.bindings()?.inspect(request) ?? runtimeUnavailable('toolBindings'),
      resolve: request => input.bindings()?.resolve(request) ?? runtimeUnavailable('toolBindings'),
      recover: request => input.bindings()?.recover(request) ?? runtimeUnavailable('toolBindings'),
    },
    environments: {
      adoption: input.environment.adoption,
      prepare: request => environment()?.prepare(request) ?? runtimeUnavailable('toolEnvironments'),
      inspectPreparation: request =>
        environment()?.inspectPreparation(request) ?? runtimeUnavailable('toolEnvironments'),
      release: request => environment()?.release(request) ?? runtimeUnavailable('toolEnvironments'),
      inspectRelease: request =>
        environment()?.inspectRelease(request) ?? runtimeUnavailable('toolEnvironments'),
    },
    catalog: {
      inspect: request => input.catalog()?.inspect(request) ?? runtimeUnavailable('toolCatalog'),
      inspectEach: request =>
        input.catalog()?.inspectEach(request) ?? runtimeUnavailable('toolCatalog'),
      usage: request => input.catalog()?.usage(request) ?? runtimeUnavailable('toolCatalog'),
      search: request => input.catalog()?.search(request) ?? runtimeUnavailable('toolCatalog'),
    },
  }
}

export function createRuntimeDependencies(
  ctx: Context,
  input: LocalToolRuntimeInput,
  stages: RuntimeStages,
  records: RuntimeRecords,
  host: () => ToolInstanceHost<unknown> | null,
  { admit, rejectAdmission, knows, liveness }: CallAdmission,
): ToolDependencies<unknown, ToolMessageContentBlock, ToolEnvironmentValue> & {
  forwardSource: ToolForwardSource<unknown>
  programSource: ToolProgramSource<unknown>
} {
  const rejectedCapacity = () => ({
    kind: 'rejected' as const,
    failure: {
      kind: 'unavailable' as const,
      dependency: 'tool-executor',
      diagnostic: 'The executor is absent, retired or its known-call capacity is full.',
    },
  })
  const reserveKnownCall = async <T extends Pick<ToolForwardBinding, 'call' | 'recovered'>>(
    tenant: CallAccess<unknown>['tenant'],
    bound: T,
  ): Promise<T | ReturnType<typeof rejectedCapacity>> => {
    const wake = { tenant: tenant, call: bound.call }
    if (bound.recovered && !knows(wake)) {
      const prior = await input.store.read({ kind: 'call', ...wake })
      if (prior.kind !== 'complete')
        return {
          kind: 'rejected',
          failure: {
            kind: 'unavailable',
            dependency: 'tool-executor',
            diagnostic: 'The original admission cannot be assigned to this executor.',
          },
        }
      const original = prior.records.find(row => row.kind === 'call')
      if (original !== undefined) return bound
    }
    if (!admit(wake))
      return {
        kind: 'rejected',
        failure: {
          kind: 'unavailable',
          dependency: 'tool-executor',
          diagnostic: 'The executor is retired or its known-call capacity is full.',
        },
      }
    return bound
  }
  const absent = createAbsentToolPorts<unknown>()
  const decisionsOf = (): ToolDecisionBridge<unknown> => input.decisions?.() ?? absent.toolDecisions
  const decisions: ToolDecisionBridge<unknown> = {
    inspectOperation: request => decisionsOf().inspectOperation(request),
    ensure: request => decisionsOf().ensure(request),
    inspect: request => decisionsOf().inspect(request),
    invalidate: request => decisionsOf().invalidate(request),
    resolve: request => decisionsOf().resolve(request),
  }
  return {
    ...records.ledger,
    liveness,
    admissions: {
      async admit(request) {
        const answer = await records.ledger.admissions.admit(request)
        if ('failure' in answer && answer.failure.kind !== 'commit-unknown')
          rejectAdmission(request)
        return answer
      },
    },
    ...stages,
    authority: records.authority,
    clock: input.clock,
    resultPolicy: defaultResultPolicy,
    decisions,
    resources: absent.toolResourceResponses,
    children: records.children,
    operationIdentities: createLocalOperationIdentities(),
    sourceIssuer: {
      async resolve(request) {
        if (!admit(null)) return rejectedCapacity()
        const bound = await input.sources.issuer.resolve(request)
        return bound.kind === 'bound' ? reserveKnownCall(request.tenant, bound) : bound
      },
    },
    forwardSource: {
      async resolve(request) {
        if (!admit(null)) return rejectedCapacity()
        const bound = await input.sources.forwarding.resolve(request)
        return bound.kind === 'bound' ? reserveKnownCall(request.tenant, bound) : bound
      },
      async lookup(request) {
        if (!admit(null)) return fail(rejectedCapacity().failure)
        const found = await input.sources.forwarding.lookup(request)
        if ('failure' in found || found.ok.kind !== 'bound') return found
        const reserved = await reserveKnownCall(request.tenant, found.ok.binding)
        return 'kind' in reserved && reserved.kind === 'rejected' ? fail(reserved.failure) : found
      },
    },
    programSource: {
      async resolve(request) {
        if (!admit(null)) return rejectedCapacity()
        const bound = await input.sources.programs.source.resolve(request)
        return bound.kind === 'bound' ? reserveKnownCall(request.tenant, bound) : bound
      },
    },
    instances: {
      install: driver => {
        const current = host()
        if (current === null) throw new Error('The instance host is absent.')
        return current.install(driver)
      },
      schedule: wake => host()?.schedule(wake) ?? runtimeUnavailable('toolInstanceHost'),
      publish: (execution, handle) =>
        host()?.publish(execution, handle) ?? runtimeUnavailable('toolInstanceHost'),
      withdraw: receipt => host()?.withdraw(receipt) ?? runtimeUnavailable('toolInstanceHost'),
      directory: {
        connect: request =>
          ctx.get('toolInstances')?.connect(request) ?? runtimeUnavailable('toolInstances'),
      },
    },
  }
}

export type RuntimeSourceRecovery = Pick<
  LocalToolControlSubjectsInput<unknown>,
  'project' | 'resolveSessionWork' | 'resolvePersonCall'
>

type Source = Readonly<{ kind: 'session'; session: string } | { kind: 'person'; account: string }>
const SOURCE_OWNERS = { sessionWorkPrincipals: 'session', personCalls: 'harness.person-calls' }

/** The caller a kept principal names: the work of one session, or the person of one account. */
function sourceOf(value: unknown, tenant: CallAccess<unknown>['tenant']): Source | null {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('kind' in value) ||
    value.kind !== 'acting-for-tenant' ||
    !('tenant' in value) ||
    !isTenantShape(value.tenant) ||
    canonicalDigest(value.tenant) !== canonicalDigest(tenant) ||
    !('actor' in value) ||
    typeof value.actor !== 'object' ||
    value.actor === null ||
    !('component' in value.actor) ||
    (value.actor.component !== 'sessionWorkPrincipals' &&
      value.actor.component !== 'personCalls') ||
    ('kind' in value.actor && value.actor.kind !== 'system') ||
    !('work' in value) ||
    typeof value.work !== 'object' ||
    value.work === null ||
    !('owner' in value.work) ||
    value.work.owner !== SOURCE_OWNERS[value.actor.component] ||
    !('work' in value.work) ||
    typeof value.work.work !== 'string' ||
    value.work.work.length === 0
  )
    return null
  return value.actor.component === 'personCalls'
    ? { kind: 'person', account: value.work.work }
    : { kind: 'session', session: value.work.work }
}

function resolveSource(
  recovery: RuntimeSourceRecovery,
  tenant: CallAccess<unknown>['tenant'],
  source: Source,
): ReturnType<RuntimeSourceRecovery['resolveSessionWork']> {
  if (source.kind === 'session')
    return recovery.resolveSessionWork({ tenant, session: source.session })
  return (
    recovery.resolvePersonCall?.({ tenant, account: source.account }) ??
    runtimeUnavailable('personCalls')
  )
}

export function createRuntimeSourceAccess(
  input: Readonly<{
    store: LocalToolRuntimeInput['store']
    sources: LocalToolRuntimeInput['sources']
    access: LocalToolRuntimeInput['access']
    recovery: RuntimeSourceRecovery
  }>,
): LocalInstanceInput<unknown>['resolveAccess'] {
  return async wake => {
    try {
      if (!tenantCodec.encode(wake.tenant).ok) return fail({ kind: 'denied', action: 'recover' })
      const read = await input.store.read({ kind: 'call', ...wake })
      if (read.kind !== 'complete') return runtimeUnavailable('invocation-source')
      const row = read.records.find(record => record.kind === 'call')
      if (
        row?.kind !== 'call' ||
        row.call.call !== wake.call ||
        canonicalDigest(row.call.tenant) !== canonicalDigest(wake.tenant)
      )
        return runtimeUnavailable('invocation-source')
      const call = row.call
      const binding = await input.sources.recoverBinding({
        tenant: wake.tenant,
        call: call.call,
        admission: call.admission,
        request: call.request,
      })
      if ('failure' in binding) return runtimeUnavailable('invocation-source')
      const source = sourceOf(binding.ok.principal, wake.tenant)
      if (source === null) return runtimeUnavailable('invocation-source-principal')
      const issuer = source.kind === 'session' ? 'sessionWorkPrincipals' : 'personCalls'
      const resolved = await resolveSource(input.recovery, wake.tenant, source)
      if ('failure' in resolved)
        return resolved.failure.kind === 'denied'
          ? fail({ kind: 'denied', action: 'recover' })
          : runtimeUnavailable(issuer)
      const projected = await input.recovery.project(resolved.ok)
      if ('failure' in projected)
        return projected.failure.kind === 'denied'
          ? fail({ kind: 'denied', action: 'recover' })
          : runtimeUnavailable(issuer)
      if (
        !tenantCodec.encode(projected.ok.tenant).ok ||
        canonicalDigest(sourceOf(projected.ok, wake.tenant)) !== canonicalDigest(source)
      )
        return fail({ kind: 'denied', action: 'recover' })
      const access = { ...wake, principal: resolved.ok }
      const verified = await input.sources.guard.verify({
        ...access,
        operation: call.admission,
        request: call.request,
      })
      if (verified.kind === 'forged' || verified.kind === 'denied')
        return fail({ kind: 'denied', action: 'recover' })
      if (verified.kind !== 'trusted') return runtimeUnavailable('invocation-source')
      for (const action of ['recover', 'write'] as const) {
        const verdict = await input.access.guard.qualify({ ...access, action })
        if (verdict.kind === 'denied') return fail({ kind: 'denied', action })
        if (verdict.kind !== 'allowed') return runtimeUnavailable('tool-access')
      }
      return succeed(access)
    } catch {
      return runtimeUnavailable('invocation-source')
    }
  }
}
