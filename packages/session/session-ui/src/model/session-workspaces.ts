import type { TenantId } from '@omne-harness/public-contract'
import type { Outbox } from './draft-desk.ts'
import { followList } from './list-changes.ts'
import { SessionDriver, type SessionDriverDeps } from './session-driver.ts'

export type SessionLease = Readonly<{ driver: SessionDriver; release: () => void }>

type Of<K extends 'newPlace' | 'together' | 'leftOut' | 'created'> = NonNullable<
  SessionDriverDeps[K]
>
type Scoped = Readonly<{
  newPlace: (scope: string) => ReturnType<Of<'newPlace'>>
  together: (scope: string, ...asked: Parameters<Of<'together'>>) => ReturnType<Of<'together'>>
  leftOut: (scope: string, ...told: Parameters<Of<'leftOut'>>) => void
  created: (scope: string, session: string) => void
}>
type WorkspacesDeps = Omit<SessionDriverDeps, 'tenant' | 'outbox' | keyof Scoped> &
  Readonly<{
    starts?: Scoped
    outbox?: (scope: string) => Outbox
    /** Told when the sessions of a scope may have changed, or the person came back to the window. */
    changed?: (scope: string) => void
  }>

type Held = { readonly driver: SessionDriver; readonly unfollow: () => void; users: number }

export function onReturn(read: () => void): () => void {
  const back = (): void => {
    if (document.visibilityState === 'visible') read()
  }
  window.addEventListener('focus', back)
  document.addEventListener('visibilitychange', back)
  return () => {
    window.removeEventListener('focus', back)
    document.removeEventListener('visibilitychange', back)
  }
}

export class SessionWorkspaces {
  readonly #deps: Omit<WorkspacesDeps, 'starts' | 'outbox' | 'changed'>
  readonly #starts: Scoped | undefined
  readonly #outbox: WorkspacesDeps['outbox']
  readonly #changed: WorkspacesDeps['changed']
  readonly #held = new Map<string, Held>()

  constructor({ starts, outbox, changed, ...deps }: WorkspacesDeps) {
    this.#deps = deps
    this.#outbox = outbox
    this.#changed = changed
    this.#starts = starts
  }

  acquire(scope: string, tenant: TenantId): SessionLease {
    const held = this.#held.get(scope) ?? this.#create(scope, tenant)
    held.users += 1
    let released = false
    return {
      driver: held.driver,
      release: () => {
        if (released) return
        released = true
        held.users -= 1
        if (held.users > 0) return
        this.#held.delete(scope)
        held.unfollow()
        held.driver.dispose()
      },
    }
  }

  /** The driver held for a scope now, if some view holds it; it makes none. */
  peek(scope: string): SessionDriver | undefined {
    return this.#held.get(scope)?.driver
  }

  cameBack(): void {
    for (const [scope, held] of this.#held) {
      held.driver.cameBack()
      this.#changed?.(scope)
    }
  }

  #create(scope: string, tenant: TenantId): Held {
    const starts = this.#starts
    const driver = new SessionDriver({
      ...this.#deps,
      tenant,
      ...(this.#outbox === undefined ? {} : { outbox: this.#outbox(scope) }),
      ...(starts === undefined
        ? {}
        : {
            newPlace: () => starts.newPlace(scope),
            together: (...asked) => starts.together(scope, ...asked),
            leftOut: (...told) => starts.leftOut(scope, ...told),
            created: session => starts.created(scope, session),
          }),
    })
    driver.loadList()
    // A window out of sight reads nothing: it reads once when the person is back.
    const unfollow = followList(this.#deps.client, tenant, () => {
      if (document.visibilityState !== 'visible') return
      driver.listChanged()
      this.#changed?.(scope)
    })
    const held = { driver, unfollow, users: 0 }
    this.#held.set(scope, held)
    return held
  }
}
