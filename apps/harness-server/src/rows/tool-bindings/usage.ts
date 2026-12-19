import type { Context } from '@deepseek-ai/cordis'
import type { PrincipalVerifier } from '@omne-harness/identity'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import type { Usage, UsageFailure } from '@omne-harness/usage-contract'
import { usageKey } from '@omne-harness/usage-cordis-contract/cordis'
import {
  attachUsage,
  type BoundUsage,
  type UsageToolFailure,
  type UsageToolRead,
  type UsageToolSpan,
} from '@omne-harness/usage-tools'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { domainCallerOf } from './domain-caller.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>
export type UsageBindingPorts = Readonly<{
  verifier(): PrincipalVerifier | undefined
  usage(): Usage<unknown> | undefined
  /** The instant a read that names no end runs up to, in epoch milliseconds. */
  now(): number
}>

/** The start of a read that names none: before any fact a source can hold. */
const FIRST = '1970-01-01T00:00:00.000Z'
/** How the tool names the fields the query service names its own way. */
const FIELDS: Readonly<Record<string, string>> = {
  scope: 'session',
  groupBy: 'group_by',
  after: 'cursor',
}

function failureOf(failure: UsageFailure): UsageToolFailure {
  switch (failure.kind) {
    case 'invalid':
      return {
        kind: 'invalid',
        field: FIELDS[failure.field] ?? failure.field,
        reason: failure.reason,
      }
    case 'unsupported':
      return { kind: 'invalid', field: 'session', reason: 'unsupported' }
    case 'not-found':
      return { kind: 'not-found' }
    case 'denied':
      return { kind: 'denied' }
    case 'too-large':
      return { kind: 'too-large', limit: failure.limit }
    case 'unavailable': {
      const { dependency } = failure
      const what = dependency.kind === 'source' ? `source ${dependency.name}` : 'session scope'
      return { kind: 'unavailable', diagnostic: `${what}: ${failure.diagnostic}` }
    }
  }
}

/** The usage reads of one call: the call's principal and tenant, never anything the model named. */
export function createBoundUsage(parent: Parent, ports: UsageBindingPorts): BoundUsage {
  const { principal, tenant } = parent
  const access = { principal, tenant }
  /** The service and what the read is over; only a verified session work principal of this tenant reads. */
  const settle = async (
    span: UsageToolSpan,
  ): Promise<
    | Readonly<{ failure: UsageToolFailure }>
    | Readonly<{ usage: Usage<unknown>; read: UsageToolRead }>
  > => {
    const usage = ports.usage()
    if (usage === undefined)
      return { failure: { kind: 'unavailable', diagnostic: 'the usage query is not available' } }
    const caller = await domainCallerOf(ports.verifier(), principal, tenant)
    if (caller === undefined) return { failure: { kind: 'denied' } }
    return {
      usage,
      read: {
        session: span.session ?? caller.session,
        from: span.from ?? FIRST,
        to: span.to ?? new Date(ports.now() + 1).toISOString(),
      },
    }
  }
  return {
    async query(input) {
      const settled = await settle(input)
      if ('failure' in settled) return settled
      const { usage, read } = settled
      const answer = await usage.query({
        ...access,
        scope: { kind: 'session', session: read.session },
        range: { from: read.from, to: read.to },
        zone: input.zone,
        bucket: input.bucket,
        groupBy: input.groupBy,
      })
      return 'failure' in answer
        ? { failure: failureOf(answer.failure) }
        : { ok: { ...read, result: answer.ok } }
    },
    async records(input) {
      const settled = await settle(input)
      if ('failure' in settled) return settled
      const { usage, read } = settled
      const answer = await usage.records({
        ...access,
        scope: { kind: 'session', session: read.session },
        range: { from: read.from, to: read.to },
        after: input.cursor,
        limit: input.limit,
      })
      return 'failure' in answer
        ? { failure: failureOf(answer.failure) }
        : { ok: { ...read, page: answer.ok } }
    },
  }
}

/** Attaches the usage reads; the query service is read per call, so taking it away shows at once. */
export function bindReleaseUsage(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  const usage = createBoundUsage(parent, {
    verifier: () => toolRuntimeHolder(ctx).verifier(),
    usage: () => ctx.get(usageKey) as Usage<unknown> | undefined,
    now: () =>
      /* wall-clock: clock-source -- the end of a usage read that names no end. */ Date.now(),
  })
  return attachUsage(scope, usage)
}
