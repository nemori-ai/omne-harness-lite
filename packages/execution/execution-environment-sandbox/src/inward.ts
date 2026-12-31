import type {
  EnvironmentBinding,
  EnvironmentProvider,
  FacilityRequest,
  ManagedResource,
  OriginalAcquisition,
  Placement,
  ProviderAcquireInput,
  ResourceLedger,
} from '@omne-harness/execution-environment-contract'

export const HOST: EnvironmentBinding = Object.freeze({ kind: 'host_machine' })

/** What is asked of this provider for the sandbox, asked of the host provider for the host. */
export const onHost = <R extends FacilityRequest<unknown>>(request: R): R => ({
  ...request,
  binding: HOST,
})

/** Two names for the same things: outside they belong to the sandbox provider, inside to the host provider it keeps for
 *  itself. Whoever recovers one later asks for it by the name it was given outside. */
export function namesOf(outside: string, host: EnvironmentProvider) {
  const inPlacement = (placement: Placement): Placement => ({
    ...placement,
    requirement: {
      allowedBindings: [HOST],
      facilities: placement.requirement.facilities,
      isolation: [],
    },
    binding: HOST,
    provider: { name: host.name, generation: host.generation, version: host.version },
    continuity: host.continuity,
    quotaDomain: host.quotaDomain,
  })
  const outResource = (resource: ManagedResource): ManagedResource => ({
    ...resource,
    provider: outside,
  })
  const inResource = (resource: ManagedResource): ManagedResource => ({
    ...resource,
    provider: host.name,
  })
  const planning = <L extends Pick<ResourceLedger, 'plan'>>(ledger: L): L => ({
    ...ledger,
    plan: (resource: ManagedResource) => ledger.plan(outResource(resource)),
  })
  /** `held`: with all it has down as running holding the sandbox. */
  const inAcquire = (
    given: ProviderAcquireInput,
    held: <L extends Pick<ResourceLedger, 'plan' | 'stopped'>>(ledger: L) => L,
  ): ProviderAcquireInput => {
    const { retention } = given
    return {
      ...given,
      placement: inPlacement(given.placement),
      ledger: held(planning(given.ledger)),
      ...(retention && {
        retention: {
          ...retention,
          ledger: held(planning(retention.ledger)),
          ...(retention.processes && { processes: held(planning(retention.processes)) }),
        },
      }),
    }
  }
  return {
    inAcquire,
    inOriginal: (original: OriginalAcquisition): OriginalAcquisition => ({
      ...original,
      placement: inPlacement(original.placement),
    }),
    inResource,
    outAnswer: <A extends Readonly<{ kind: string }>>(answer: A): A =>
      'resources' in answer
        ? { ...answer, resources: (answer.resources as ManagedResource[]).map(outResource) }
        : answer,
  }
}
