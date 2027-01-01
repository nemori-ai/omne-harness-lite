import { isLoopPointPosition } from '@omne-harness/agent-contract'
import type {
  Adoption,
  Dimension,
  EnabledExtension,
  ExtensionPosition,
  LoopExtensionDeclaration,
  LoopPointPosition,
  AgentPoint,
} from '@omne-harness/agent-contract'
import type {
  EnabledExtensionsView,
  EnabledMember,
  NamedExtension,
} from '@omne-harness/loop-extension-contract'

/** What the assets and the settings say of one extension the tenant holds. Unavailable is a fact of its own, never a default. */
export type ExtensionFacts = Readonly<{
  capability: string
  assetRef: string
  holding: 'enabled' | 'disabled'
  placed?: true
  winner:
    | Readonly<{
        kind: 'version'
        version: string
        declaration: LoopExtensionDeclaration<ExtensionPosition> | null
      }>
    | Readonly<{ kind: 'none' }>
    | Readonly<{ kind: 'unavailable' }>
  run:
    | Readonly<{ kind: 'value'; value: boolean }>
    | Readonly<{ kind: 'absent' }>
    | Readonly<{ kind: 'unavailable' }>
}>

export type EnabledViewResult =
  | Readonly<{ kind: 'view'; view: EnabledExtensionsView }>
  | Readonly<{ kind: 'unavailable'; capability: string }>

type Decision = EnabledMember | 'out' | 'unavailable'

// The conditions, in the order that reads the least: a disabled holding is out whatever else is unreadable.
function decide(facts: ExtensionFacts): Decision {
  if (facts.holding === 'disabled' || facts.winner.kind === 'none') return 'out'
  if (facts.winner.kind === 'unavailable') return 'unavailable'
  const { version, declaration } = facts.winner
  if (declaration?.onlyWhereNamed === true) return 'out'
  if (facts.run.kind === 'unavailable') return 'unavailable'
  if (facts.run.kind === 'absent' || !facts.run.value) return 'out'
  if (declaration === null) return 'unavailable'
  return { capability: facts.capability, assetRef: facts.assetRef, version, declaration }
}

/** The extensions that run for a tenant now. One unreadable fact makes the whole view unavailable: no partial list. */
export function enabledView(
  extensions: readonly ExtensionFacts[],
  basis: EnabledExtensionsView['basis'],
): EnabledViewResult {
  const members: EnabledMember[] = []
  for (const facts of extensions) {
    const decided = decide(facts)
    if (decided === 'unavailable') return { kind: 'unavailable', capability: facts.capability }
    if (decided !== 'out') members.push(decided)
  }
  return { kind: 'view', view: { members, basis } }
}

const unusable = (reason: string): NamedExtension => ({ kind: 'unusable', reason })

export function namedExtension(facts: ExtensionFacts | undefined): NamedExtension {
  if (facts === undefined) return unusable('this tenant does not hold it')
  const { holding, winner, capability, assetRef, placed } = facts
  if (holding === 'disabled') return unusable('it is disabled')
  if (winner.kind === 'none') return unusable('no version of it is in force')
  if (winner.kind === 'unavailable' || winner.declaration === null)
    return { kind: 'unavailable', diagnostic: `the extension ${capability} cannot be read` }
  const { version, declaration } = winner
  if (isLoopPointPosition(declaration.position))
    return unusable(`it stands on ${declaration.position}, a point of a loop and not of Agent`)
  const runs = declaration.implementation.kind
  if (placed === true && runs === 'command')
    return unusable('a plugin brings it, and it runs a program: only one you hold yourself may')
  return { kind: 'usable', member: { capability, assetRef, version, declaration }, runs }
}

const OWNER = 'loop-extension'

/** The exact version of a member, as the identity the Agent records with the chain and asks the implementation by. */
export function implementationOf(
  member: Pick<EnabledMember, 'capability' | 'assetRef' | 'version'>,
): Adoption {
  return {
    owner: OWNER,
    name: member.capability,
    revision: member.version,
    digest: member.assetRef,
  }
}

export function memberOfImplementation(
  implementation: Adoption,
): Pick<EnabledMember, 'capability' | 'assetRef' | 'version'> | null {
  if (implementation.owner !== OWNER) return null
  const { name: capability, revision: version, digest: assetRef } = implementation
  return { capability, assetRef, version }
}

const sameDimension = (left: Dimension | null, right: Dimension | null): boolean =>
  JSON.stringify(left) === JSON.stringify(right)

type Declared = LoopExtensionDeclaration<ExtensionPosition>

const byCapability = (left: EnabledMember, right: EnabledMember): number =>
  left.capability < right.capability ? -1 : left.capability > right.capability ? 1 : 0

function placed<Where extends ExtensionPosition>(
  view: EnabledExtensionsView,
  at: (declaration: Declared) => declaration is LoopExtensionDeclaration<Where>,
): readonly EnabledExtension<Where>[] {
  return view.members.toSorted(byCapability).flatMap(member => {
    const { declaration } = member
    return at(declaration) ? [{ declaration, implementation: implementationOf(member) }] : []
  })
}

/** The members of one position, in ascending order of the capability name. */
export function membersAt(
  view: EnabledExtensionsView,
  place: Readonly<{ position: AgentPoint; dimension: Dimension | null }>,
): readonly EnabledExtension[] {
  return placed(
    view,
    (declaration): declaration is LoopExtensionDeclaration =>
      declaration.position === place.position &&
      sameDimension(declaration.dimension ?? null, place.dimension),
  )
}

/** The members put on a point a loop declares, in ascending order of the capability name. */
export function membersAtPoint(
  view: EnabledExtensionsView,
  point: LoopPointPosition,
): readonly EnabledExtension<LoopPointPosition>[] {
  return placed(
    view,
    (declaration): declaration is LoopExtensionDeclaration<LoopPointPosition> =>
      declaration.position === point,
  )
}
