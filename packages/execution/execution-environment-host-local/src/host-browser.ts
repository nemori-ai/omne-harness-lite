import { facilityResultOf, type InstanceAnswer } from '@omne-harness/browser'
import type {
  AcquisitionSettlement,
  BrowserFacility,
  FacilityRequest,
  FacilityResult,
} from '@omne-harness/execution-environment-contract'
import type { TenantId } from '@omne-harness/legal-identity'

export type BrowserOperation = 'open' | 'find' | 'read' | 'act' | 'shot' | 'tabs'

export type SeatCall =
  | {
      readonly op: BrowserOperation
      readonly scope: string
      readonly input: Readonly<Record<string, unknown>>
    }
  | { readonly op: 'release'; readonly scope: string }
  | { readonly op: 'where'; readonly tab: string }

export type SeatAnswer =
  | { readonly kind: 'answered'; readonly answer: unknown }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unavailable'; readonly holderGone: boolean }
  | { readonly kind: 'unknown' }

/** The one way to a tenant's browser: ask the worker that holds the tenant unit. */
export interface BrowserSeat {
  ask(tenant: TenantId, call: SeatCall): Promise<SeatAnswer>
}

export type BrowserPrerequisites = 'satisfied' | 'unsatisfied' | 'unknown'

export type HostBrowser = Readonly<{
  seat: BrowserSeat
  prerequisites: () => Promise<BrowserPrerequisites>
}>

function inputOf(request: FacilityRequest<unknown>): Readonly<Record<string, unknown>> {
  const { requestId: _id, access: _access, origin: _origin, binding: _binding, ...input } = request
  return input
}

/** The browser facility of one acquisition: it knows only the tenant and scope it was acquired for. */
export function createBrowserFacility(
  seat: BrowserSeat,
  tenant: TenantId,
  scope: string,
): BrowserFacility<unknown> {
  const over =
    (op: BrowserOperation) =>
    async <T>(request: FacilityRequest<unknown>): Promise<FacilityResult<T>> => {
      const asked = await seat.ask(tenant, { op, scope, input: inputOf(request) })
      if (asked.kind === 'answered')
        return facilityResultOf(request.requestId, asked.answer as InstanceAnswer<T>)
      if (asked.kind === 'unknown') return { kind: 'unknown', requestId: request.requestId }
      return { kind: 'rejected', requestId: request.requestId, reason: 'unavailable' }
    }
  return {
    open: over('open'),
    find: over('find'),
    read: over('read'),
    act: over('act'),
    shot: over('shot'),
    tabs: over('tabs'),
  }
}

/** A holder that is gone took its browser with it; one that cannot be asked leaves the release to do again. */
export async function releaseBrowserScope(
  seat: BrowserSeat,
  tenant: TenantId,
  scope: string,
): Promise<AcquisitionSettlement | undefined> {
  const asked = await seat.ask(tenant, { op: 'release', scope })
  if (asked.kind === 'unknown') return { kind: 'unknown' }
  if (asked.kind === 'unavailable' && !asked.holderGone) return { kind: 'unavailable' }
  return undefined
}

/** Where a tab of the tenant is now, for the release detail of an action; undefined when not known. */
export async function browserTabWhere(
  seat: BrowserSeat,
  tenant: TenantId,
  tab: string,
): Promise<string | undefined> {
  const asked = await seat.ask(tenant, { op: 'where', tab })
  return asked.kind === 'answered' && typeof asked.answer === 'string' ? asked.answer : undefined
}
