import type { Json, PortRead, ProgramCalls } from '@omne-harness/drb-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { ToolInvocationQueries } from '@omne-harness/tool-contract'
import { decodeToolInvocationRef } from '@omne-harness/tool-contract/provider'

export const NO_ROUTE =
  'this deployment has no way to make a call for an asker that brings no calling of its own'
export const NO_SYSTEM_READ =
  'the tool runtime admits no system principal to read calls, so which calls of a DRB are still running cannot be read'

const unread = (reason: string): PortRead<never> => ({ kind: 'unavailable', reason })
const plain = (value: unknown): Json => JSON.parse(JSON.stringify(value)) as Json

/** DRB's program calls over the tool runtime: a call is read in the name of who asks; nothing is called for an asker without a calling. */
export function drbProgramCalls(
  queries: () => Pick<ToolInvocationQueries<unknown, never>, 'lookup'> | undefined,
): ProgramCalls {
  return {
    call: async () => ({ kind: 'unavailable', reason: NO_ROUTE }),
    unsettled: async () => unread(NO_SYSTEM_READ),
    async outcome(asker, call) {
      const tenant = tenantCodec.parse(asker.tenant)
      const reference = decodeToolInvocationRef(call)
      if (!tenant.ok || 'failure' in reference) return unread('no call of this tenant is named so')
      const faces = queries()
      if (faces === undefined) return unread('the tool runtime is not there')
      const found = await faces
        .lookup({ principal: asker.principal, tenant: tenant.value, reference: reference.ok })
        .catch(() => undefined)
      if (found === undefined) return unread('the tool runtime did not answer')
      if ('failure' in found) return unread(`the tool runtime answered ${found.failure.kind}`)
      if (found.ok.kind === 'not-accepted')
        return { kind: 'read', value: { state: 'not-accepted' } }
      const { state } = found.ok
      return {
        kind: 'read',
        value:
          state.phase === 'settled'
            ? plain({ state: 'settled', terminal: state.terminal, effect: state.effect })
            : { state: state.phase },
      }
    },
  }
}
