import {
  facilityResultOf,
  type CardAnswer,
  type GivenBack,
  type InstanceAnswer,
  type Knowing,
  type Shown,
  type TabPicture,
  type TabWhere,
} from '@omne-harness/browser'
import type {
  AcquisitionSettlement,
  FacilityRequest,
  FacilityResult,
} from '@omne-harness/execution-environment-contract'
import {
  browserFacility,
  type BrowserFacility,
  type ElementRef,
  type PageFrame,
  type TabInfo,
} from '@omne-harness/browser-contract'
import type { HostDevice } from '@omne-harness/execution-environment-host-local'
import type { TenantId } from '@omne-harness/legal-identity'
import type { BrowserPrerequisites } from './platforms.ts'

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
  | { readonly op: 'person'; readonly call: PersonCall }

/** What the person asks of the tabs of their tenant: one tab by its number, or the tabs of one scope. */
export type PersonCall =
  | { readonly kind: 'tabs'; readonly scope: string }
  | { readonly kind: 'show'; readonly tab: string; readonly present: Knowing }
  | { readonly kind: 'hide'; readonly tab: string }
  | { readonly kind: 'giveBack'; readonly tab: string; readonly card: CardAnswer | null }
  | { readonly kind: 'picture'; readonly tab: string }
  | { readonly kind: 'clearIdentity' }

export type SeatAnswer =
  | { readonly kind: 'answered'; readonly answer: unknown }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unavailable'; readonly holderGone: boolean }
  | { readonly kind: 'unknown' }

/** The one way to a tenant's browser: ask the worker that holds the tenant unit. */
export interface BrowserSeat {
  ask(tenant: TenantId, call: SeatCall): Promise<SeatAnswer>
}

export type HostBrowser = Readonly<{
  seat: BrowserSeat
  prerequisites: () => Promise<BrowserPrerequisites>
}>

/** The tenant's browser as a device the host provider offers beside its own facilities. */
export function browserDevice(browser: HostBrowser): HostDevice {
  return {
    key: browserFacility.key,
    descriptor: browserFacility as HostDevice['descriptor'],
    facility: (tenant, scope) => createBrowserFacility(browser.seat, tenant, scope),
    release: (tenant, scope) => releaseBrowserScope(browser.seat, tenant, scope),
    prerequisites: () => browser.prerequisites(),
  }
}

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

export type Reach<T> =
  | Readonly<{ kind: 'answered'; value: T }>
  | Readonly<{ kind: 'absent' | 'unavailable' | 'unknown' }>

type Fields = Readonly<Record<string, unknown>>
const fields = (value: unknown): Fields | undefined =>
  typeof value === 'object' && value !== null ? (value as Fields) : undefined
const oneOf =
  <T extends string>(...values: readonly T[]) =>
  (answer: unknown): T | undefined =>
    values.find(value => value === answer)

function tabOf(value: unknown): TabInfo | undefined {
  const tab = fields(value)
  const hold = fields(tab?.hold)
  const held = hold?.holder === 'agent' || hold?.holder === 'person'
  return tab !== undefined && text(tab.tab) && text(tab.url) && text(tab.title) && held
    ? (tab as unknown as TabInfo)
    : undefined
}

function tabsOf(answer: unknown): readonly TabInfo[] | undefined {
  if (!Array.isArray(answer)) return undefined
  const tabs = answer.map(tabOf)
  return tabs.every(tab => tab !== undefined) ? tabs : undefined
}

function givenBackOf(answer: unknown): GivenBack | undefined {
  const plain = oneOf('returned', 'card-waits', 'not-found')(answer)
  if (plain !== undefined) return plain
  const ask = fields(answer)?.ask
  return text(ask) ? { ask } : undefined
}

function frameOf(value: unknown): PageFrame | undefined {
  const frame = fields(value)
  const image = fields(frame?.image)
  const drawn =
    image !== undefined &&
    image.mediaType === 'image/png' &&
    image.bytes instanceof Uint8Array &&
    typeof image.width === 'number' &&
    typeof image.height === 'number'
  return frame !== undefined && text(frame.tab) && text(frame.takenAt) && drawn
    ? (frame as unknown as PageFrame)
    : undefined
}

function pictureOf(answer: unknown): TabPicture | 'not-found' | undefined {
  if (answer === 'not-found') return answer
  const picture = fields(answer)
  const info = tabOf(picture?.info)
  const frame = frameOf(picture?.frame)
  return info === undefined || frame === undefined ? undefined : { info, frame }
}

/** The person reaches the tabs of their tenant only by asking its holder, as the facility does. */
export function personBrowser(seat: BrowserSeat) {
  async function ask<T>(
    tenant: TenantId,
    call: PersonCall,
    read: (answer: unknown) => T | undefined,
  ): Promise<Reach<T>> {
    const asked = await seat.ask(tenant, { op: 'person', call })
    if (asked.kind !== 'answered') return { kind: asked.kind }
    const value = read(asked.answer)
    return value === undefined ? { kind: 'unknown' } : { kind: 'answered', value }
  }
  return {
    tabs: (tenant: TenantId, scope: string) => ask(tenant, { kind: 'tabs', scope }, tabsOf),
    show: (tenant: TenantId, tab: string, present: Knowing) =>
      ask<Shown>(
        tenant,
        { kind: 'show', tab, present },
        oneOf('shown', 'not-present', 'not-found', 'failed'),
      ),
    hide: (tenant: TenantId, tab: string) =>
      ask(tenant, { kind: 'hide', tab }, oneOf('hidden', 'not-found')),
    giveBack: (tenant: TenantId, tab: string, card: CardAnswer | null) =>
      ask(tenant, { kind: 'giveBack', tab, card }, givenBackOf),
    picture: (tenant: TenantId, tab: string) => ask(tenant, { kind: 'picture', tab }, pictureOf),
    clearIdentity: (tenant: TenantId) =>
      ask(tenant, { kind: 'clearIdentity' }, oneOf('cleared', 'unavailable')),
  }
}

export type PersonBrowser = ReturnType<typeof personBrowser>
