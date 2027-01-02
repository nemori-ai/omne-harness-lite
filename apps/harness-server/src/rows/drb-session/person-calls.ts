import { randomUUID } from 'node:crypto'
import type { Asker, CallOutcome, Json, ProgramCalls } from '@omne-harness/drb-contract'
import type { PrincipalVerifier } from '@omne-harness/identity'
import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import { succeed } from '@omne-harness/operation-result'
import { canonicalDigest } from '@omne-harness/tool'
import {
  judgeToolDelivery,
  type ConsumerRef,
  type ToolAvailability,
  type ToolCatalog,
  type ToolInvokeOutcome,
  type ToolInvokeRequest,
  type ToolResultReceiver,
} from '@omne-harness/tool-contract'
import { toolAvailabilityReference } from '@omne-harness/tool-contract/provider'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import type { DrbDirectoryTargets } from '@omne-harness/session-adapters/cordis'
import { askedModeOf } from '@omne-harness/tool-host-local'
import { callOf, consumerOf, directoryInDrb } from '../../entry/tool-requests.ts'
import { toolLimitsOf, type ToolSettingReads } from '../../entry/tool-limits.ts'
import type { ToolRelease } from '../../entry/tool-release.ts'
import { classify } from '../authorization/principals.ts'
import { HELD_TOOL_SETTINGS } from '../tool-host/held-tools.ts'
import {
  failedCall,
  resultTextOf,
  settledOutcomeOf,
  type ChildReads,
} from '../tool-bindings/drb-calling.ts'
import {
  accountTextOf,
  PERSON_CALL_CONSUMER,
  personCallOf,
  personScopeRefOf,
} from '../tool-runtime/person-call.ts'
import { RELEASE_REQUEST_CONTEXT, runToolScope } from '../tool-runtime/scope.ts'

export const NO_ROUTE =
  'this deployment has no way to make a call for an asker that brings no calling of its own'
const INTENT = 'a person did this operation of a DRB member'
const RECHECK_MS = 1_000

type Runtime = Readonly<{
  invoke(
    input: Readonly<{ principal: unknown; tenant: TenantId; request: ToolInvokeRequest }>,
  ): Promise<ToolInvokeOutcome>
  queries: ChildReads
}>

export type PersonCallPorts = ToolSettingReads &
  Readonly<{
    verifier(): PrincipalVerifier | undefined
    issue(tenant: TenantId): unknown
    places: DrbDirectoryTargets<unknown>['places']
    catalog(): ToolCatalog<unknown> | undefined
    runtime(): Runtime | undefined
    release(): ToolRelease
    arrivals: PersonArrivals
  }>

/** The calls of persons whose result came: each waiting access request is woken by its reference. */
export type PersonArrivals = Readonly<{
  arrived(reference: string): void
  wait(reference: string, ms: number): Promise<void>
}>

export function createPersonArrivals(): PersonArrivals {
  const waiting = new Map<string, Set<() => void>>()
  return {
    arrived(reference) {
      for (const wake of waiting.get(reference) ?? []) wake()
      waiting.delete(reference)
    },
    wait(reference, ms) {
      return new Promise<void>(resolve => {
        const wakes = waiting.get(reference) ?? new Set()
        const wake = () => {
          clearTimeout(timer)
          wakes.delete(wake)
          resolve()
        }
        const timer = setTimeout(wake, ms)
        wakes.add(wake)
        waiting.set(reference, wakes)
      })
    },
  }
}

/** Takes what Tool delivers for persons' calls: it wakes the request that waits; the result stays in the ledger. */
export function personCallReceiver(arrivals: PersonArrivals): ToolResultReceiver<unknown, never> {
  return {
    async push({ access, delivery }) {
      const judged = judgeToolDelivery({ tenant: access.tenant, delivery })
      if ('failure' in judged) return { failure: { kind: 'invalid', ...judged.failure } }
      if (personCallOf(access.principal, access.tenant) === undefined)
        return { failure: { kind: 'denied' } }
      if (delivery.kind === 'result') arrivals.arrived(String(delivery.key.reference))
      return succeed({
        key: delivery.key,
        evidence: {
          owner: PERSON_CALL_CONSUMER.owner,
          record: `person-calls/${canonicalDigest(delivery.key)}`,
          revision: '1',
          digest: canonicalDigest(delivery.key),
        },
      })
    },
  }
}

async function loggedIn(
  verifier: PrincipalVerifier | undefined,
  principal: unknown,
  tenant: TenantId,
): Promise<boolean> {
  const who = classify(principal)
  if (verifier === undefined || who?.column !== 'login') return false
  const checked = await verifier.verify(principal).catch(() => undefined)
  return checked?.kind === 'verified' && tenantEquals(who.principal.tenant, tenant)
}

const unavailable = (reason: string): CallOutcome => ({ kind: 'unavailable', reason })
const refused = (reason: string): CallOutcome => ({ kind: 'refused', reason })

type Found = Awaited<ReturnType<ChildReads['lookup']>>
type Available = Extract<ToolAvailability, Readonly<{ kind: 'available' }>>
type Usable = Extract<Awaited<ReturnType<PersonCallPorts['places']>>, Readonly<{ kind: 'usable' }>>
type Trusted = Extract<ToolRelease, Readonly<{ kind: 'trusted' }>>
type Target = Readonly<{ tool: string; command: string }>

export type TenantCalls = Pick<ProgramCalls, 'call'> &
  Readonly<{
    callNowhere(tenant: TenantId, target: Target, args: Json, why: string): Promise<CallOutcome>
  }>

/** The call as it stands, read as the person: its end when it has one, else null. */
export async function endOf(
  runtime: Pick<Runtime, 'queries'>,
  at: Readonly<{ principal: unknown; tenant: TenantId }>,
  call: string,
): Promise<CallOutcome | null> {
  const reference = call as never
  const found: Found | undefined = await runtime.queries
    .lookup({ ...at, reference })
    .catch(() => undefined)
  if (found === undefined) return null
  if ('failure' in found)
    return found.failure.kind === 'unavailable' ? null : ({ kind: 'unknown', call } as const)
  if (found.ok.kind !== 'found') return { kind: 'unknown', call } as const
  const { state } = found.ok
  if (state.phase !== 'settled') return null
  const { result } = state
  const read = await resultTextOf(after =>
    runtime.queries.readResult({ ...at, reference, result, after }),
  )
  if (state.terminal.kind === 'completed') return settledOutcomeOf(call, found, read)
  const told = read?.failure
  if (told !== undefined && told.effect !== 'unknown') return failedCall(call, told.message)
  if (state.effect.kind === 'unknown') return { kind: 'unknown', call } as const
  const failed = state.terminal.kind
  return { kind: 'called', call, result: { failed, effect: state.effect.kind } } as const
}

/** What taking the call came to: its reference to wait on, or an end already. */
export function answerOf(outcome: ToolInvokeOutcome): CallOutcome | string {
  switch (outcome.kind) {
    case 'accepted':
      return String(outcome.reference)
    case 'commit-unknown':
      return { kind: 'unknown', call: String(outcome.reference) }
    case 'association-unknown':
      return { kind: 'unknown', call: null }
    case 'rejected':
      return outcome.failure.kind === 'unavailable'
        ? unavailable(outcome.failure.diagnostic)
        : refused(`the tool runtime answered ${outcome.failure.kind}`)
  }
}

/** Waits for the end of a call the request is waiting on: woken by its arrival, read again now and then. */
export async function untilEnd(
  runtime: Pick<Runtime, 'queries'>,
  at: Readonly<{ principal: unknown; tenant: TenantId }>,
  call: string,
  arrivals: PersonArrivals,
  every = RECHECK_MS,
): Promise<CallOutcome> {
  for (;;) {
    const ended = await endOf(runtime, at, call)
    if (ended !== null) return ended
    await arrivals.wait(call, every)
  }
}

export function createPersonCalls(ports: PersonCallPorts): Pick<ProgramCalls, 'call'> {
  const route = createTenantCalls(ports)
  return {
    async call(asker, target, args, on) {
      const parsed = tenantCodec.parse(asker.tenant)
      if (!parsed.ok || !(await loggedIn(ports.verifier(), asker.principal, parsed.value)))
        return unavailable(NO_ROUTE)
      return route.call(asker, target, args, on)
    },
  }
}

function createPreparing(ports: PersonCallPorts) {
  async function availableTarget(
    catalog: ToolCatalog<unknown>,
    at: Readonly<{ principal: unknown; tenant: TenantId; target: Target; release: Trusted }>,
  ): Promise<Available | CallOutcome> {
    const { principal, tenant, target, release } = at
    const inspected = await catalog
      .inspect({
        principal,
        tenant,
        name: target.tool,
        command: target.command,
        consumer: consumerOf(release),
      })
      .catch(() => undefined)
    if (inspected === undefined || 'failure' in inspected)
      return unavailable('the tool catalog did not answer for the target')
    if (inspected.ok.kind !== 'available')
      return refused(`the tool ${target.tool} is not adopted or not usable now`)
    return inspected.ok
  }

  async function requestOf(
    parts: Readonly<{
      tenant: TenantId
      account: string
      target: Target
      args: Json
      intent: string
      given: Usable | null
      release: Trusted
      availability: Available
    }>,
  ): Promise<ToolInvokeRequest | CallOutcome> {
    const { tenant, account, target, args, intent, given, release, availability } = parts
    const { definition } = availability
    const effective = JSON.stringify(
      definition.kind === 'function' ? args : { command: target.command, intent, params: args },
    )
    const called = callOf(definition, effective)
    if ('answer' in called) return refused(called.answer)
    const main = given?.places.find(place => place.main)
    if (main === undefined && definition.declarations.environment !== null)
      return refused(
        given === null
          ? 'the target works in a directory, and there is none here'
          : 'this DRB gives no directory for the target to work in',
      )
    const at = main?.state === 'usable' ? { directory: main.directory } : {}
    const scope = decodeScopeRef({ ref: personScopeRefOf(tenant) })
    if ('failure' in scope) return unavailable('the person has no scope of its own')
    const fixedArguments = { original: effective, effective, complete: true } as const
    const settled = await toolLimitsOf(
      { availability, command: called.command, arguments: fixedArguments },
      tenant,
      ports,
    )
    if ('failure' in settled) return unavailable(settled.failure)
    const consumer = {
      ...PERSON_CALL_CONSUMER,
      work: account,
      position: randomUUID(),
    } as unknown as ConsumerRef
    const entry = release.manifest.entries.find(each => each.asset.name === definition.name)
    const request: ToolInvokeRequest = {
      availability: toolAvailabilityReference(availability),
      command: called.command,
      arguments: fixedArguments,
      label: called.label,
      settings: entry?.settings ?? HELD_TOOL_SETTINGS,
      context: RELEASE_REQUEST_CONTEXT,
      workspace: null,
      ...(main === undefined || given === null
        ? {}
        : { directory: directoryInDrb({ ...given, ...at }) }),
      requesterScope: scope.ok,
      resources: [],
      scope: runToolScope(tenant, consumer),
      consumer,
      batchDecision: null,
      mode: askedModeOf(definition, effective),
      limits: { concurrency: null, scopeBudget: null, ...settled.ok.limits },
    }
    return request
  }

  return async function prepare(
    principal: unknown,
    asked: Readonly<{
      tenant: TenantId
      account: string
      target: Target
      args: Json
      intent: string
      given: Usable | null
    }>,
  ) {
    const { tenant, target } = asked
    const release = ports.release()
    const catalog = ports.catalog()
    if (release.kind !== 'trusted' || catalog === undefined)
      return unavailable('the release or the tool catalog is not there')
    const availability = await availableTarget(catalog, { principal, tenant, target, release })
    if (availability.kind !== 'available') return availability
    return requestOf({ ...asked, release, availability })
  }
}

/** A call of its own in the tenant's environment; the caller has judged who it is for. */
export function createTenantCalls(ports: PersonCallPorts): TenantCalls {
  const prepare = createPreparing(ports)
  async function made(
    tenant: TenantId,
    asked: Readonly<{ target: Target; args: Json; intent: string }>,
    placed: () => Promise<Usable | CallOutcome | null>,
    accepted?: Parameters<ProgramCalls['call']>[3]['accepted'],
  ): Promise<CallOutcome> {
    const principal = ports.issue(tenant)
    const account = accountTextOf(tenant)
    const runtime = ports.runtime()
    if (principal === undefined || account === undefined || runtime === undefined)
      return unavailable('the call of a person cannot be made now')
    const given = await placed()
    if (given !== null && given.kind !== 'usable') return given
    const request = await prepare(principal, { ...asked, tenant, account, given })
    if ('kind' in request) return request
    const invoked = await runtime.invoke({ principal, tenant, request }).catch(() => undefined)
    if (invoked === undefined) return { kind: 'unknown', call: null }
    const answer = answerOf(invoked)
    if (typeof answer !== 'string') return answer
    await accepted?.(answer)
    return untilEnd(runtime, { principal, tenant }, answer, ports.arrivals)
  }

  return {
    async call(
      asker: Asker,
      target: Target,
      args: Json,
      on: Parameters<ProgramCalls['call']>[3],
    ): Promise<CallOutcome> {
      const parsed = tenantCodec.parse(asker.tenant)
      if (!parsed.ok) return unavailable(NO_ROUTE)
      const tenant = parsed.value
      const placed = async () => {
        const at = { principal: asker.principal, tenant, drb: on.drb, before: [] }
        const given = await ports.places(at)
        if (given.kind === 'refused') return refused(given.reason)
        return given.kind === 'unavailable' ? unavailable(given.diagnostic) : given
      }
      return made(tenant, { target, args, intent: INTENT }, placed, on.accepted)
    },
    callNowhere: (tenant, target, args, intent) =>
      made(tenant, { target, args, intent }, async () => null),
  }
}
