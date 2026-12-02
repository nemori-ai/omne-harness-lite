// What the release-tree tests of Models share: how the planned agent calls Models, how its answers
// read, and the Model call a Models call made, as Model keeps it.
import type { TenantId } from '@omne-harness/legal-identity'
import { modelRuntimeKey } from '@omne-harness/model-cordis-contract/cordis'
import { identitiesOf, type CallPurpose } from '@omne-harness/model-tools'
import { resolveToolInvocationRef } from '@omne-harness/tool-contract'
import { toolRuntimeHolder } from '../../../src/rows/tool-runtime/holder.ts'
import type { PlannedCall } from '../../support/planned-calls.ts'
import type { ReleaseTree } from '../../support/release-tree.ts'

// Models is not resident in the coding definition: the agent reaches it through Tools.
export const models = (command: string, params: Record<string, unknown> = {}): PlannedCall => ({
  tool: 'Tools',
  command: 'execute',
  params: { name: 'Models', command, arguments: params },
})

/** The JSON of each answer of one Models command in what the agent was given. */
export function answersOf(said: string, command: string): Record<string, unknown>[] {
  const head = new RegExp(`done Models ${command}[^\\n]*\\n(\\{.*\\})`, 'gu')
  return [...said.matchAll(head)].map(
    match => JSON.parse(match[1] ?? '{}') as Record<string, unknown>,
  )
}

/** The first model of a kind that can be used now, as Models search lists it. */
export function usable(said: string): string {
  const [listed] = answersOf(said, 'search')
  const line = ((listed?.['models'] ?? []) as Record<string, unknown>[]).find(
    item => item['usable'],
  )
  if (line === undefined) throw new Error(`no usable model in ${said}`)
  return String(line['model'])
}

/** The tool calls Tools ran Models in, in order: the result reference a read of each names is
 * `tr1.` and the base64url of `[1, invocation reference, result version]`. */
export function forwardedCalls(said: string, tenant: TenantId): string[] {
  return [...said.matchAll(/^reference\s*: tr1\.(\S+)$/gmu)].map(match => {
    const [, invocation] = JSON.parse(
      Buffer.from(match[1] ?? '', 'base64url').toString(),
    ) as unknown[]
    const parts = resolveToolInvocationRef(invocation, tenant)
    if ('failure' in parts) throw new Error(JSON.stringify(parts.failure))
    return parts.ok.call
  })
}

/** The Model call a Models call made, as Model keeps it, read as the work principal of its session. */
export async function modelCallOf(
  tree: ReleaseTree,
  tenant: TenantId,
  session: string,
  call: string,
  purpose: CallPurpose,
) {
  const model = tree.scope.get(modelRuntimeKey)
  if (model === undefined) throw new Error('Model is not here')
  const { reference } = identitiesOf(tenant, session, call, purpose)
  const issued = await toolRuntimeHolder(tree.scope)
    .workPrincipals()
    ?.forSession({ actor: 'coordinator', tenant, session: session as never })
  if (issued === undefined || !('ok' in issued)) throw new Error(JSON.stringify(issued))
  const found = await model.calls.inspect({ principal: issued.ok, tenant, reference })
  if ('failure' in found || found.ok.kind !== 'found') throw new Error(JSON.stringify(found))
  return found.ok.state
}
