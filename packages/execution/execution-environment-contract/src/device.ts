import type { TenantId } from '@omne-harness/legal-identity'
import type { EnvironmentFacilities, FacilityDescriptor, FacilityKey } from './facility.ts'
import type { AcquisitionSettlement, ProviderFacts } from './environment.ts'

/** Whether this machine can offer a device, as the provider facts say it. */
export type HostPrerequisite = ProviderFacts['prerequisites']

/** A facility brought to the host beside files, command and terminal, by whoever has it: its key, how it is made for a
 * tenant's scope, what a scope holds released, and whether this machine can offer it. */
export type HostDevice = Readonly<{
  key: FacilityKey
  descriptor: FacilityDescriptor<FacilityKey>
  facility(tenant: TenantId, scope: string): EnvironmentFacilities[FacilityKey]
  release(tenant: TenantId, scope: string): Promise<AcquisitionSettlement | undefined>
  /** What it holds is the scope's: the end of one acquisition of the scope is no reason to release it. */
  readonly heldByScope?: true
  prerequisites(): Promise<HostPrerequisite>
}>
