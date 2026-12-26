import {
  facilityResultOf,
  type BrowserInstance,
  type GivenBack,
  type InstanceAnswer,
  type FilePart,
  type FileTaken,
  type PersonBatch,
  type PersonUse,
  type QuestionAnswer,
  type SeenTab,
  type TabWhere,
  type Turned,
} from '@omne-harness/browser'
import type {
  AcquisitionSettlement,
  FacilityRequest,
  FacilityResult,
  HostDevice,
} from '@omne-harness/execution-environment-contract'
import {
  browserFacility,
  type BrowserFacility,
  type ElementRef,
} from '@omne-harness/browser-contract'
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

type Open = Parameters<BrowserInstance['openForPerson']>[1]

export type PersonCall =
  | { readonly kind: 'list' | 'clearIdentity' }
  | { readonly kind: 'open'; readonly scope: string; readonly input: Open }
  | { readonly kind: 'take'; readonly tab: string; readonly returnAfterMs: number | null }
  | { readonly kind: 'lock' | 'unlock' | 'close'; readonly tab: string }
  | {
      readonly kind: 'heard'
      readonly tab: string
      readonly notice: string
      readonly interrupted: boolean
    }
  | { readonly kind: 'giveBack'; readonly tab: string; readonly did: 'done' | 'cannot' }
  | {
      readonly kind: 'replied'
      readonly tab: string
      readonly token: string
      readonly heard: boolean
    }
  | { readonly kind: 'use'; readonly tab: string; readonly batch: PersonBatch }
  | { readonly kind: 'handFile'; readonly tab: string; readonly part: FilePart }
  | {
      readonly kind: 'answer'
      readonly tab: string
      readonly ask: number
      readonly answer: QuestionAnswer | null
    }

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

function tabOf(value: unknown): SeenTab | undefined {
  const tab = fields(value)
  const hold = fields(tab?.hold)
  const held = hold?.holder === 'agent' || hold?.holder === 'person'
  return tab !== undefined && text(tab.tab) && text(tab.scope) && text(tab.url) && held
    ? (tab as unknown as SeenTab)
    : undefined
}

function tabsOf(answer: unknown): readonly SeenTab[] | undefined {
  if (!Array.isArray(answer)) return undefined
  const tabs = answer.map(tabOf)
  return tabs.every(tab => tab !== undefined) ? tabs : undefined
}

function turnedOf(answer: unknown): Turned | 'not-found' | undefined {
  if (answer === 'not-found') return answer
  const { scope, notice } = fields(answer) ?? {}
  return text(scope) && (notice === null || text(notice)) ? { scope, notice } : undefined
}

function givenBackOf(answer: unknown): GivenBack | 'not-found' | undefined {
  const turned = turnedOf(answer)
  if (typeof turned !== 'object') return turned
  const reply = fields(answer)?.reply
  if (reply === null) return { ...turned, reply }
  const { token, did, stopped } = fields(reply) ?? {}
  if (!text(token) || (did !== 'done' && did !== 'cannot') || typeof stopped !== 'boolean')
    return undefined
  return { ...turned, reply: { token, did, stopped } }
}

const usedOf = oneOf<PersonUse>('done', 'invalid', 'not-found', 'not-operating')

const handedOf = oneOf<Exclude<PersonUse, 'done'> | FileTaken>(
  'taken',
  'not-in-order',
  'too-large',
  'invalid',
  'not-found',
  'not-operating',
)

function openedOf(answer: unknown): InstanceAnswer<string> | undefined {
  const { kind, value, reason } = fields(answer) ?? {}
  if (kind === 'unknown') return { kind }
  if (kind === 'done' && text(value)) return { kind, value }
  return kind === 'rejected' && text(reason) ? (answer as InstanceAnswer<string>) : undefined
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
    list: (tenant: TenantId) => ask(tenant, { kind: 'list' }, tabsOf),
    open: (tenant: TenantId, scope: string, input: Open) =>
      ask(tenant, { kind: 'open', scope, input }, openedOf),
    take: (tenant: TenantId, tab: string, returnAfterMs: number | null) =>
      ask(tenant, { kind: 'take', tab, returnAfterMs }, turnedOf),
    lock: (tenant: TenantId, tab: string) => ask(tenant, { kind: 'lock', tab }, turnedOf),
    close: (tenant: TenantId, tab: string) => ask(tenant, { kind: 'close', tab }, turnedOf),
    unlock: (tenant: TenantId, tab: string) =>
      ask(tenant, { kind: 'unlock', tab }, oneOf('unlocked', 'not-found')),
    /** The agent heard the notice of a turn; `interrupted`: it was at work, so it is told once the tab comes back. */
    heard: (tenant: TenantId, tab: string, notice: string, interrupted: boolean) =>
      ask(tenant, { kind: 'heard', tab, notice, interrupted }, oneOf('noted')),
    giveBack: (tenant: TenantId, tab: string, did: 'done' | 'cannot') =>
      ask(tenant, { kind: 'giveBack', tab, did }, givenBackOf),
    replied: (tenant: TenantId, tab: string, token: string, heard: boolean) =>
      ask(tenant, { kind: 'replied', tab, token, heard }, turnedOf),
    use: (tenant: TenantId, tab: string, batch: PersonBatch) =>
      ask(tenant, { kind: 'use', tab, batch }, usedOf),
    handFile: (tenant: TenantId, tab: string, part: FilePart) =>
      ask(tenant, { kind: 'handFile', tab, part }, handedOf),
    answer: (tenant: TenantId, tab: string, to: number, answer: QuestionAnswer | null) =>
      ask(tenant, { kind: 'answer', tab, ask: to, answer }, usedOf),
    clearIdentity: (tenant: TenantId) =>
      ask(tenant, { kind: 'clearIdentity' }, oneOf('cleared', 'unavailable')),
  }
}

export type PersonBrowser = ReturnType<typeof personBrowser>

export async function personalAnswer(
  instance: BrowserInstance,
  call: PersonCall,
): Promise<unknown> {
  const { person } = instance
  switch (call.kind) {
    case 'list':
      return instance.list()
    case 'open':
      return instance.openForPerson(call.scope, call.input)
    case 'close':
      return instance.closeForPerson(call.tab)
    case 'take':
      return person.take(call.tab, call.returnAfterMs)
    case 'lock':
      return person.lock(call.tab)
    case 'unlock':
      return person.unlock(call.tab)
    case 'heard':
      person.heard(call.tab, call.notice, call.interrupted)
      return 'noted'
    case 'giveBack':
      return person.giveBack(call.tab, call.did)
    case 'replied':
      return person.replied(call.tab, call.token, call.heard)
    case 'use':
      return person.use(call.tab, call.batch)
    case 'handFile':
      return person.handFile(call.tab, call.part)
    case 'answer':
      return person.answer(call.tab, call.ask, call.answer)
    case 'clearIdentity':
      return instance.clearTenantIdentity()
  }
}
