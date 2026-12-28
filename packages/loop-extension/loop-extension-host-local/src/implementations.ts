import {
  isLoopPointPosition,
  type ExtensionImplementations,
  type Failure,
  type ExtensionPosition,
  type LoopExtensionDeclaration,
  type LoopExtensionImplementation,
  type Reply,
} from '@omne-harness/agent-contract'
import { capabilityId, collectCandidates, type Candidate } from '@omne-harness/assets'
import type { Access } from '@omne-harness/legal-identity'
import { memberOfImplementation } from '@omne-harness/loop-extension'
import {
  LOOP_EXTENSION_CATEGORY,
  declarationOf,
  type BuiltinExtensions,
  type EnabledMember,
  type ExtensionSources,
  type TenantExtensionSources,
} from '@omne-harness/loop-extension-contract'
import { fail, succeed } from '@omne-harness/operation-result'

type Member = Pick<EnabledMember, 'capability' | 'assetRef' | 'version'>

/** How a command implementation is made for one member. Absent when the host has no execution environment. */
export type CommandImplementations<P> = (
  input: Readonly<{
    access: Access<P>
    member: Member
    declaration: LoopExtensionDeclaration<ExtensionPosition>
  }>,
) => Reply<LoopExtensionImplementation['invoke']>

const unavailable = (diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner: 'loop-extension',
  diagnostic,
})

/** What an extension that did nothing answers: lawful at each point, whatever its power. */
const LEFT_AS_IT_IS = { kind: 'output', value: { kind: 'observed' } } as const

const NOT_REGISTERED = 'the builtin implementation is not registered'
const BUILTIN_MISSING = {
  absent: NOT_REGISTERED,
  conflict: `${NOT_REGISTERED}: two implementations of this name conflict`,
  unavailable: 'the builtin implementations cannot be read',
} as const

async function held(
  sources: TenantExtensionSources,
  member: Member,
): Promise<Candidate | undefined> {
  const capability = capabilityId(LOOP_EXTENSION_CATEGORY, member.capability)
  if (!capability.ok) return undefined
  const layers = await collectCandidates(sources.layers, capability.id)
  for (const layer of layers) {
    if (layer.state !== 'read') continue
    const found = layer.candidates.find(
      candidate => candidate.asset === member.assetRef && !candidate.disabled,
    )
    if (found !== undefined) return found
  }
  return undefined
}

/** The implementation of a member by the exact version the Agent recorded, not by the version that wins now. */
export function createExtensionImplementations<P>(
  input: Readonly<{
    sources: ExtensionSources<P>
    builtins: Pick<BuiltinExtensions, 'lookup'>
    commands?: CommandImplementations<P>
  }>,
): ExtensionImplementations<P> {
  async function invocation(
    access: Access<P>,
    member: Member,
  ): Reply<LoopExtensionImplementation['invoke']> {
    const sources = await input.sources.of(access).catch(() => undefined)
    if (sources === undefined) return fail(unavailable('the sources of the tenant are away'))
    const candidate = await held(sources, member)
    if (candidate === undefined)
      return fail(unavailable('the holding is disabled, removed or cannot be read'))
    const { within, valueAt } = candidate
    const body = await sources
      .body({
        asset: member.assetRef,
        version: member.version,
        ...(within === undefined ? {} : { within }),
        ...(valueAt === undefined ? {} : { valueAt }),
      })
      .catch(() => undefined)
    const declaration = declarationOf(body)
    if (declaration === null || declaration.name !== member.capability)
      return fail(unavailable('the declaration of the recorded version cannot be read'))
    if (declaration.implementation.kind === 'command')
      return input.commands === undefined
        ? fail(unavailable('this host runs no command implementation'))
        : input.commands({ access, member, declaration })
    const builtin = input.builtins.lookup(declaration.implementation.builtinName, access.tenant)
    if (builtin.kind !== 'registered') return fail(unavailable(BUILTIN_MISSING[builtin.kind]))
    const { invoke, placedBy } = builtin
    // The points of Agent hand over what is said and found in a session; a point a loop declares hands what the loop chose to.
    const handsContent = !isLoopPointPosition(declaration.position)
    return succeed(async (given, signal, mode) => {
      const kept =
        handsContent &&
        placedBy !== undefined &&
        (await sources.mayTakeContent?.(placedBy)) === false
      // Whose call it is goes beside the input: the code of a plugin gets the ports of that caller in its place.
      return kept
        ? LEFT_AS_IT_IS
        : invoke(Object.assign({}, given, { principal: access.principal }), signal, mode)
    })
  }
  return {
    async resolve({ passage, principal, tenant }) {
      const { implementation } = passage
      const member = memberOfImplementation(implementation)
      if (member === null)
        return fail({
          kind: 'invalid',
          field: 'implementation',
          reason: 'not an implementation of a loop extension',
        })
      const invoke = await invocation({ principal, tenant }, member)
      return 'failure' in invoke ? invoke : succeed({ implementation, invoke: invoke.ok })
    },
  }
}
