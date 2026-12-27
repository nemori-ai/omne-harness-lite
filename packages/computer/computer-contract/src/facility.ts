import {
  describeFacility,
  type FacilityDescriptor,
  type FacilityRequest,
  type FacilityResult,
} from '@omne-harness/execution-environment-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { ActReport, ActStep } from './acting.ts'
import type { AppClass, AppIdentity, AppInfo } from './apps.ts'
import type { GivenWindow } from './person.ts'
import type { Answer, Permission } from './refusal.ts'
import type { ScreenPart } from './screens.ts'
import type {
  ElementInfo,
  ElementRef,
  Found,
  ReadPart,
  WindowBrief,
  WindowFrame,
  WindowRef,
} from './windows.ts'

type Asked<P, Input = unknown> = FacilityRequest<P> & Readonly<Input>
type Told<T> = Promise<FacilityResult<Answer<T>>>
export type Allowed = Readonly<{ app: string; class: AppClass; site: string | null }>

export interface DesktopFacility<P> {
  apps(request: Asked<P>): Told<readonly AppInfo[]>
  open(
    request: Asked<P, { allowed: Allowed; window: WindowRef | null; file?: string }>,
  ): Told<WindowBrief>
  find(
    request: Asked<P, { allowed: Allowed; window: WindowRef; query: string; role: string | null }>,
  ): Told<Found>
  read(
    request: Asked<
      P,
      {
        allowed: Allowed
        window: WindowRef
        what: 'text' | 'structure'
        scope: ElementRef | null
        cursor: string | null
      }
    >,
  ): Told<ReadPart>
  shot(
    request: Asked<
      P,
      {
        allowed: Allowed
        window: WindowRef
        scope: ElementRef | null
        /** A part of the last picture of the window, in its pixels, to see it larger. */
        region?: ScreenPart | null
        longSide: number
      }
    >,
  ): Told<WindowFrame>
  /** Does the steps one after the other and stops at the first that is not done. Asked again it would do them again. */
  act(
    request: Asked<
      P,
      { allowed: Allowed; window: WindowRef; steps: readonly ActStep[]; look: boolean }
    >,
  ): Told<ActReport>
  /** With a card that asks them; `token` is that of its call. Taken back not `answered`: nobody waits for it any more. */
  give(
    request: Asked<P, { window: WindowRef; token: string; returnAfterMs: number | null }>,
  ): Told<GivenWindow>
  /** `name`: the window as `give` named it. */
  takeBack(request: Asked<P, { token: string; answered: boolean; name?: string }>): Told<null>
  /** Stops what this scope has under way, between two keys, and answers once no more of it comes. */
  stop(request: Asked<P>): Told<Readonly<{ stopped: number }>>
  /** Brings up what the system asks before it gives a permission. Only a person's own click leads here. */
  guide(
    request: Asked<P, { permissions: readonly Permission[] }>,
  ): Told<Readonly<{ missing: readonly Permission[] }>>
  done(request: Asked<P, { window: WindowRef | null }>): Told<Readonly<{ released: number }>>
}

declare module '@omne-harness/execution-environment-contract' {
  interface EnvironmentFacilities {
    desktop: DesktopFacility<unknown>
  }
}

export const desktopFacility: FacilityDescriptor<'desktop'> = describeFacility('desktop', {
  apps: 'guarded',
  open: 'guarded',
  find: 'guarded',
  read: 'guarded',
  shot: 'guarded',
  act: 'guarded',
  give: 'guarded',
  takeBack: 'guarded',
  stop: 'guarded',
  guide: 'guarded',
  done: 'guarded',
})

/** Tells which application a name means, before anybody is asked to allow it. It starts nothing and waits for no work. */
export interface AppDirectory {
  identify(
    tenant: TenantId,
    app: string,
    window: WindowRef | null,
  ): Promise<Answer<AppIdentity & AppPlace>>
  names(
    tenant: TenantId,
    window: WindowRef,
    elements: readonly ElementRef[],
  ): Promise<Answer<WindowNames>>
}
export type WindowNames = Readonly<{
  title: string
  elements: readonly (Pick<ElementInfo, 'role' | 'name'> | null)[]
}>
export type AppPlace = Readonly<{
  site: string | null
  running: boolean
  standing: AppInfo['standing']
  liftable: boolean
}>
