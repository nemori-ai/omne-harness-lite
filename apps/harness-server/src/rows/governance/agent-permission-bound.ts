import type { Adoption, AgentAdoptions, AgentDefinition } from '@omne-harness/agent-contract'
import type {
  PermissionConstraint,
  PermissionDefinition,
  PermissionScope,
} from '@omne-harness/permissions'
import { canonicalDigest } from '@omne-harness/tool'
import type { Superior } from '../agent-adoptions/lineage.ts'

type Gate = Readonly<{ scope: PermissionScope; definition: PermissionDefinition }>

export const OWN_CONSTRAINT = 'agent-definition'

/** What a definition bounds at this gate; one that names a value the gate has not cannot be held to. */
function boundBy(
  id: string,
  adoption: Adoption,
  { permissionBounds }: Pick<AgentDefinition, 'permissionBounds'>,
  { scope, definition }: Gate,
): PermissionConstraint {
  const sourceRef = canonicalDigest({ owner: OWN_CONSTRAINT, adoption })
  const bound = permissionBounds?.find(
    candidate =>
      candidate.capabilityId === definition.capabilityId &&
      candidate.enforcementKey === definition.enforcementKey,
  )
  const values = definition.values.map(value => value.id)
  if (bound !== undefined && bound.allowedSet.some(value => !values.includes(value)))
    return { id, kind: 'unavailable', sourceRef }
  return {
    id,
    kind: 'available',
    sourceRef,
    revision: canonicalDigest({ adoption, definition }),
    scope,
    capabilityId: definition.capabilityId,
    enforcementKey: definition.enforcementKey,
    effect: { kind: 'bound', allowedSet: [...(bound?.allowedSet ?? values)] },
  }
}

/** The definition an action runs by, as far as the judging of it goes. */
export type ActingDefinition = Readonly<{
  adoption: Adoption
  definition: Pick<AgentDefinition, 'name' | 'letThrough'>
}>

export async function readAgentPermissionConstraint<P>(
  input: Gate &
    Readonly<{
      adoptions: Pick<AgentAdoptions<P>, 'resolve'>
      resolution: Parameters<AgentAdoptions<P>['resolve']>[0]
    }>,
): Promise<Readonly<{ constraint: PermissionConstraint; acting?: ActingDefinition }>> {
  const adoption = structuredClone(input.resolution.adoption)
  const gate = structuredClone({ scope: input.scope, definition: input.definition })
  const sourceRef = canonicalDigest({ owner: OWN_CONSTRAINT, adoption })
  const unavailable = {
    constraint: { id: OWN_CONSTRAINT, kind: 'unavailable', sourceRef },
  } as const
  try {
    const resolved = await input.adoptions.resolve({ ...input.resolution, adoption })
    if ('failure' in resolved) return unavailable
    const { definition } = resolved.ok
    return {
      constraint: boundBy(OWN_CONSTRAINT, adoption, definition, gate),
      acting: { adoption, definition },
    }
  } catch {
    return unavailable
  }
}

/** The bounds of every session above, each under a name of its own: work sent out is held to what holds its sender. */
export function superiorConstraints(
  superiors: readonly Pick<Superior, 'adoption' | 'definition'>[] | undefined,
  gate: Gate,
): readonly PermissionConstraint[] {
  if (superiors === undefined)
    return [
      { id: `${OWN_CONSTRAINT}/above`, kind: 'unavailable', sourceRef: `${OWN_CONSTRAINT}/above` },
    ]
  return superiors.map(({ adoption, definition }, level) =>
    boundBy(`${OWN_CONSTRAINT}/above/${level + 1}`, adoption, definition, gate),
  )
}
