import type { AppIdentity } from './apps.ts'
import type { WindowInfo, WindowRef } from './windows.ts'

export const PERMISSIONS = ['accessibility', 'screen-recording'] as const
export type Permission = (typeof PERMISSIONS)[number]

export const ABSENCES = [
  'locked',
  'another-user',
  'another-server',
  'another-tenant',
  'list-unread',
  'helper',
  'unsupported',
] as const
export type Absence = (typeof ABSENCES)[number]

export const LIMITERS = ['product', 'assembly', 'tenant', 'system', 'person', 'nobody'] as const
export type Limiter = (typeof LIMITERS)[number]

export type Refusal =
  | Readonly<{ why: 'no-such-app'; near: readonly string[] }>
  | Readonly<{ why: 'many-apps'; apps: readonly AppIdentity[] }>
  | Readonly<{ why: 'many-windows'; windows: readonly WindowInfo[] }>
  /** The call named another class than the application has; with the right one it is asked the right question. */
  | Readonly<{ why: 'other-class'; app: AppIdentity }>
  | Readonly<{ why: 'other-site'; site: string | null }>
  | Readonly<{ why: 'off-limits'; by: 'product' | 'assembly' | 'tenant'; words: string | null }>
  | Readonly<{ why: 'not-running-and-not-started'; by: 'product' | 'tenant' }>
  | Readonly<{ why: 'person-here' }>
  | Readonly<{ why: 'no-window' }>
  | Readonly<{ why: 'not-on-screen' }>
  | Readonly<{ why: 'not-answering' }>
  | Readonly<{ why: 'passwords-unsure' }>
  | Readonly<{ why: 'closed' }>
  | Readonly<{ why: 'stale' }>
  | Readonly<{ why: 'needs-permission'; missing: readonly [Permission, ...Permission[]] }>
  /** The system gave the permission for some applications, and this is not one of them. */
  | Readonly<{ why: 'app-withheld' }>
  | Readonly<{ why: 'held' }>
  | Readonly<{ why: 'too-many-windows' }>
  /** `dialog`: a question another session brought up; `keys`: one may still be down; `record`: it cannot be written. */
  | Readonly<{ why: 'busy'; with: 'others' | 'dialog' | 'keys' | 'record' }>
  /** What became of the last steps in this window is not known, or it was out of sight since. */
  | Readonly<{ why: 'look-first' }>
  | Readonly<{ why: 'look-only'; liftable: boolean }>
  | Readonly<{ why: 'no-such-file' }>
  | Readonly<{ why: 'runs-when-opened' }>
  | Readonly<{ why: 'no-quiet-way' }>
  | Readonly<{ why: 'cut-off' }>
  /** A step here was refused by one way only, and nothing was tried by its place in a picture since. Said once. */
  | Readonly<{ why: 'not-tried-by-sight' }>
  | Readonly<{ why: 'locked'; what: 'all' | 'app' | 'window' }>
  /** The person took the window over, or was asked to do something in it: then `token` is that of the call that asks. */
  | Readonly<{ why: 'with-person'; token: string | null; window: WindowRef | null }>
  | Readonly<{ why: 'away'; because: Absence }>

export type Answer<T> =
  | Readonly<{ kind: 'given'; value: T }>
  /** `did`: what was done all the same before it came to this. */
  | Readonly<{ kind: 'refused'; refusal: Refusal; did?: 'started' | 'handed-file' }>

export type Limit = Readonly<{ by: Limiter; changeable: boolean }>

const ABSENCE_LIMITS: Readonly<Record<Absence, Limit>> = {
  locked: { by: 'person', changeable: true },
  'another-user': { by: 'person', changeable: true },
  'another-server': { by: 'person', changeable: true },
  'another-tenant': { by: 'assembly', changeable: false },
  'list-unread': { by: 'nobody', changeable: false },
  helper: { by: 'nobody', changeable: false },
  unsupported: { by: 'system', changeable: false },
}

export function limitOf(refusal: Refusal): Limit {
  switch (refusal.why) {
    case 'no-such-app':
    case 'many-apps':
    case 'many-windows':
    case 'other-class':
    case 'other-site':
    case 'no-window':
    case 'not-on-screen':
    case 'not-answering':
    case 'passwords-unsure':
    case 'closed':
    case 'stale':
    case 'held':
    case 'too-many-windows':
    case 'busy':
    case 'look-first':
    case 'no-such-file':
    case 'no-quiet-way':
    case 'not-tried-by-sight':
      return { by: 'nobody', changeable: false }
    case 'look-only':
      return { by: 'product', changeable: refusal.liftable }
    case 'runs-when-opened':
      return { by: 'product', changeable: false }
    case 'cut-off':
    case 'locked':
    case 'with-person':
      return { by: 'person', changeable: true }
    case 'person-here':
      return { by: 'person', changeable: true }
    case 'off-limits':
    case 'not-running-and-not-started':
      return { by: refusal.by, changeable: refusal.by !== 'product' }
    case 'needs-permission':
    case 'app-withheld':
      return { by: 'system', changeable: true }
    case 'away':
      return ABSENCE_LIMITS[refusal.because]
  }
}
