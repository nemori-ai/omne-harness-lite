import { HandsLost, type Desktop } from '@omne-harness/computer'
import {
  desktopFacility,
  type Answer,
  type AppDirectory,
  type DesktopFacility,
  type ElementRef,
  type HandedBack,
  type LockAt,
  type PersonBatch,
  type PersonDesktop,
  type ScreenPart,
  type WindowRef,
} from '@omne-harness/computer-contract'
import type {
  AcquisitionSettlement,
  FacilityRequest,
  FacilityResult,
  HostDevice,
  HostPrerequisite,
} from '@omne-harness/execution-environment-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { StartUnknown } from './eyes.ts'
import { HelperLost } from './helper.ts'

type Operation = keyof DesktopFacility<unknown>
type Input<O extends Operation> = Omit<
  Parameters<DesktopFacility<unknown>[O]>[0],
  keyof FacilityRequest<unknown>
>

export type DesktopCall =
  | { [O in Operation]: Readonly<{ op: O; scope: string; input: Input<O> }> }[Operation]
  | Readonly<{ op: 'release'; scope: string }>
  | Readonly<{ op: 'standing'; scope: string }>
  | Readonly<{ op: 'identify'; app: string; window: WindowRef | null }>
  | Readonly<{ op: 'names'; window: WindowRef; elements: readonly ElementRef[] }>
  | Readonly<{ op: 'screens' | 'keep-out' | 'ways-off' | 'person-desktop' }>
  | Readonly<{ op: 'reopen'; way: string; app: string | null }>
  | Readonly<{ op: 'take'; window: string; returnAfterMs: number | null }>
  | Readonly<{ op: 'use'; window: string; batch: PersonBatch }>
  | Readonly<{ op: 'lock' | 'unlock'; at: LockAt }>
  | Readonly<{ op: 'give-back'; window: string; did: HandedBack['did'] }>
  | Readonly<{ op: 'replied'; window: string; token: string; heard: boolean }>
  | Readonly<{ op: 'watch'; window: string; pixels: number }>
  | Readonly<{ op: 'sights' | 'unwatch'; watch: number }>
  | Readonly<{
      op: 'screen-picture'
      input: Readonly<{ screen: string; part: ScreenPart | null }>
    }>

export type DesktopReply =
  | Readonly<{ kind: 'answered'; answer: Answer<unknown> }>
  | Readonly<{ kind: 'unavailable' | 'unknown' }>

/** The one way to the desktop of this machine: ask whoever holds it. */
export interface DesktopHolder {
  ask(tenant: TenantId, call: DesktopCall): Promise<DesktopReply>
}

const answered = (answer: Answer<unknown>): DesktopReply => ({ kind: 'answered', answer })
const NO_HELPER = { kind: 'refused', refusal: { why: 'away', because: 'helper' } } as const

/** What the holder does with a call. */
export async function answerDesktop(
  desktop: Desktop,
  tenant: string,
  call: DesktopCall,
): Promise<DesktopReply> {
  try {
    if (call.op === 'release')
      return (await desktop.release(scopeOf(tenant, call.scope)))
        ? answered({ kind: 'given', value: null })
        : { kind: 'unknown' }
    return answered(await perform(desktop, tenant, call))
  } catch (error) {
    if (error instanceof StartUnknown || error instanceof HandsLost) return { kind: 'unknown' }
    // It went on after an application was started or handed a file, or before: from here nobody can tell.
    if (error instanceof HelperLost && call.op === 'open') return { kind: 'unknown' }
    if (error instanceof HelperLost) return answered(NO_HELPER)
    throw error
  }
}

/** Whom a window is written down for: with the tenant, so that whoever reads it back knows whose session it was. */
const scopeOf = (tenant: string, scope: string) => JSON.stringify([tenant, scope])
export function readScope(text: string): Readonly<{ tenant: string; scope: string }> | undefined {
  const [tenant, scope] = JSON.parse(text) as readonly unknown[]
  return typeof tenant === 'string' && typeof scope === 'string' ? { tenant, scope } : undefined
}

/** The scopes as sessions know them; one the holder kept for another tenant is not told. */
function personDesktop(answer: Answer<PersonDesktop>, tenant: string): Answer<PersonDesktop> {
  if (answer.kind === 'refused') return answer
  const windows = answer.value.windows.flatMap(window => {
    const of = readScope(window.scope)
    return of?.tenant === tenant ? [{ ...window, scope: of.scope }] : []
  })
  return { kind: 'given', value: { ...answer.value, windows } }
}

async function perform(
  desktop: Desktop,
  tenant: string,
  call: Exclude<DesktopCall, { op: 'release' }>,
): Promise<Answer<unknown>> {
  switch (call.op) {
    case 'identify':
      return desktop.identify(tenant, call.app, call.window)
    case 'names':
      return desktop.names(tenant, call.window, call.elements)
    case 'screens':
      return desktop.screens(tenant)
    case 'screen-picture':
      return desktop.screenPicture(tenant, call.input)
    case 'keep-out':
      return desktop.keepOut(tenant)
    case 'ways-off':
      return desktop.waysOff(tenant)
    case 'reopen':
      return desktop.reopen(tenant, call.way, call.app)
    case 'person-desktop':
      return personDesktop(await desktop.person.windows(tenant), tenant)
    case 'take':
      return desktop.person.take(tenant, call.window, call.returnAfterMs)
    case 'use':
      return desktop.person.use(tenant, call.window, call.batch)
    case 'lock':
      return desktop.person.lock(tenant, call.at)
    case 'unlock':
      return desktop.person.unlock(tenant, call.at)
    case 'give-back':
      return desktop.person.giveBack(tenant, call.window, call.did)
    case 'replied':
      return desktop.person.replied(tenant, call)
    case 'watch':
      return desktop.person.watch(tenant, call.window, call.pixels)
    case 'sights':
      return desktop.person.sights(tenant, call.watch)
    case 'unwatch':
      return desktop.person.unwatch(tenant, call.watch)
  }
  const scope = scopeOf(tenant, call.scope)
  switch (call.op) {
    case 'apps':
      return desktop.apps(tenant)
    case 'open':
      return desktop.open(tenant, scope, call.input)
    case 'find':
      return desktop.find(tenant, scope, call.input)
    case 'read':
      return desktop.read(tenant, scope, call.input)
    case 'shot':
      return desktop.shot(tenant, scope, call.input)
    case 'act':
      return desktop.act(tenant, scope, call.input)
    case 'give':
      return desktop.give(tenant, scope, call.input)
    case 'takeBack':
      return desktop.takeBack(tenant, scope, call.input)
    case 'stop':
      return desktop.stop(tenant, scope)
    case 'guide':
      return desktop.guide(tenant, call.input.permissions)
    case 'standing':
      return desktop.standing(tenant, scope)
    case 'done':
      return desktop.done(tenant, scope, call.input.window)
  }
}

function facilityOf(
  holder: DesktopHolder,
  tenant: TenantId,
  scope: string,
): DesktopFacility<unknown> {
  const over =
    <O extends Operation>(op: O) =>
    async (request: FacilityRequest<unknown> & Input<O>): Promise<FacilityResult<never>> => {
      const { requestId, access: _access, origin: _origin, binding: _binding, ...input } = request
      const reply = await holder.ask(tenant, { op, scope, input } as unknown as DesktopCall)
      if (reply.kind === 'answered')
        return { kind: 'done', requestId, value: reply.answer as never }
      if (reply.kind === 'unknown') return { kind: 'unknown', requestId }
      return { kind: 'rejected', requestId, reason: 'unavailable' }
    }
  return {
    apps: over('apps'),
    open: over('open'),
    find: over('find'),
    read: over('read'),
    shot: over('shot'),
    act: over('act'),
    give: over('give'),
    takeBack: over('takeBack'),
    stop: over('stop'),
    guide: over('guide'),
    done: over('done'),
  }
}

/** The desktop as a device the host offers beside its own facilities. */
export function desktopDevice(
  holder: DesktopHolder,
  prerequisites: () => Promise<HostPrerequisite>,
): HostDevice {
  return {
    key: desktopFacility.key,
    descriptor: desktopFacility as HostDevice['descriptor'],
    heldByScope: true,
    facility: (tenant, scope) => facilityOf(holder, tenant, scope),
    async release(tenant, scope): Promise<AcquisitionSettlement | undefined> {
      const { kind } = await holder.ask(tenant, { op: 'release', scope })
      return kind === 'answered' ? undefined : { kind: 'unknown' }
    },
    prerequisites,
  }
}

export function appDirectoryAt(holder: DesktopHolder): AppDirectory {
  const told = async <T>(tenant: TenantId, call: DesktopCall): Promise<Answer<T>> => {
    const reply = await holder.ask(tenant, call)
    return reply.kind === 'answered' ? (reply.answer as Answer<T>) : NO_HELPER
  }
  return {
    identify: (tenant, app, window) => told(tenant, { op: 'identify', app, window }),
    names: (tenant, window, elements) => told(tenant, { op: 'names', window, elements }),
  }
}
