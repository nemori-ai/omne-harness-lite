import { facilityResultOf, type InstanceAnswer, type TabWhere } from '@omne-harness/browser'
import type {
  AcquisitionSettlement,
  BrowserFacility,
  ElementRef,
  FacilityRequest,
  FacilityResult,
} from '@omne-harness/execution-environment-contract'
import type { TenantId } from '@omne-harness/legal-identity'

export type BrowserOperation =
  | 'open'
  | 'find'
  | 'read'
  | 'act'
  | 'shot'
  | 'tabs'
  | 'give'
  | 'takeBack'
  | 'signInFacts'

export type SeatCall =
  | {
      readonly op: BrowserOperation
      readonly scope: string
      readonly input: Readonly<Record<string, unknown>>
    }
  | { readonly op: 'release'; readonly scope: string }
  | { readonly op: 'where'; readonly tab: string; readonly refs: readonly ElementRef[] }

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
    give: over('give'),
    takeBack: over('takeBack'),
    signInFacts: over('signInFacts'),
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

const text = (value: unknown): value is string => typeof value === 'string'

function whereOf(answer: unknown, asked: number): TabWhere | undefined {
  if (typeof answer !== 'object' || answer === null) return undefined
  const { site, elements } = answer as Record<string, unknown>
  if (!text(site) || !Array.isArray(elements) || elements.length !== asked) return undefined
  const named: TabWhere['elements'][number][] = []
  for (const each of elements as unknown[]) {
    if (each === null) named.push(null)
    else if (typeof each !== 'object') return undefined
    else {
      const { role, name } = each as Record<string, unknown>
      if (!text(role) || !text(name)) return undefined
      named.push({ role, name })
    }
  }
  return { site, elements: named }
}

/** Where a tab of the tenant is now and what the references name there, for the release of an action. */
export async function browserTabWhere(
  seat: BrowserSeat,
  tenant: TenantId,
  tab: string,
  refs: readonly ElementRef[],
): Promise<TabWhere | undefined> {
  const asked = await seat.ask(tenant, { op: 'where', tab, refs })
  return asked.kind === 'answered' ? whereOf(asked.answer, refs.length) : undefined
}
