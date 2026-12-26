import type { Asker, Json, PortRead, ProgramCalls } from '@omne-harness/drb-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { ToolInvocationQueries } from '@omne-harness/tool-contract'
import { decodeToolInvocationRef } from '@omne-harness/tool-contract/provider'

import { NO_ROUTE } from './person-calls.ts'

export { NO_ROUTE }
const unread = (reason: string): PortRead<never> => ({ kind: 'unavailable', reason })
const plain = (value: unknown): Json => JSON.parse(JSON.stringify(value)) as Json

type Queries = Pick<ToolInvocationQueries<unknown, never>, 'lookup'>
type Phase =
  | Readonly<{ state: 'not-accepted' }>
  | Readonly<{ state: 'settled'; terminal: unknown; effect: unknown }>
  | Readonly<{ state: string }>

type Person = Pick<ProgramCalls, 'call'> & Readonly<{ ofTenant(tenant: TenantId): unknown }>

/** Where one call stands now, read as the asker, or as the tenant when the system asks; a call that cannot be read is not known. */
async function phaseOf(
  queries: () => Queries | undefined,
  asker: Asker,
  call: string,
  ofTenant: Person['ofTenant'],
): Promise<PortRead<Phase>> {
  const tenant = tenantCodec.parse(asker.tenant)
  const reference = decodeToolInvocationRef(call)
  if (!tenant.ok || 'failure' in reference) return unread('no call of this tenant is named so')
  const faces = queries()
  if (faces === undefined) return unread('the tool runtime is not there')
  const principal = asker.principal ?? ofTenant(tenant.value)
  const found = await faces
    .lookup({ principal, tenant: tenant.value, reference: reference.ok })
    .catch(() => undefined)
  if (found === undefined) return unread('the tool runtime did not answer')
  if ('failure' in found) return unread(`the tool runtime answered ${found.failure.kind}`)
  if (found.ok.kind === 'not-accepted') return { kind: 'read', value: { state: 'not-accepted' } }
  const { state } = found.ok
  return {
    kind: 'read',
    value:
      state.phase === 'settled'
        ? { state: 'settled', terminal: state.terminal, effect: state.effect }
        : { state: state.phase },
  }
}
const OVER: ReadonlySet<string> = new Set(['settled', 'not-accepted'])

/** DRB's program calls over the tool runtime: a call is read in the name of who asks; only a person is called for without a calling of its own. */
export function drbProgramCalls(
  queries: () => Queries | undefined,
  person: Person = {
    call: async () => ({ kind: 'unavailable', reason: NO_ROUTE }),
    ofTenant: () => null,
  },
): ProgramCalls {
  return {
    call: (asker, target, args, on) => person.call(asker, target, args, on),
    async unsettled(asker, calls) {
      const live: string[] = []
      for (const call of new Set(calls)) {
        const phase = await phaseOf(queries, asker, call, person.ofTenant)
        if (phase.kind === 'unavailable') return phase
        if (!OVER.has(phase.value.state)) live.push(call)
      }
      return { kind: 'read', value: live }
    },
    async outcome(asker, call) {
      const phase = await phaseOf(queries, asker, call, person.ofTenant)
      return phase.kind === 'unavailable' ? phase : { kind: 'read', value: plain(phase.value) }
    },
  }
}
