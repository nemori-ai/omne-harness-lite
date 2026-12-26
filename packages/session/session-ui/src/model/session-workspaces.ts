import type { TenantId } from '@omne-harness/public-contract'
import { followList } from './list-changes.ts'
import { SessionDriver, type SessionDriverDeps } from './session-driver.ts'

export type SessionLease = Readonly<{ driver: SessionDriver; release: () => void }>

type Of<K extends 'newPlace' | 'together' | 'leftOut'> = NonNullable<SessionDriverDeps[K]>
type Scoped = Readonly<{
  newPlace: (scope: string) => ReturnType<Of<'newPlace'>>
  together: (scope: string, ...asked: Parameters<Of<'together'>>) => ReturnType<Of<'together'>>
  leftOut: (scope: string, ...told: Parameters<Of<'leftOut'>>) => void
}>
type WorkspacesDeps = Omit<SessionDriverDeps, 'tenant' | keyof Scoped> &
  Readonly<{ starts?: Scoped }>

type Held = { readonly driver: SessionDriver; readonly unfollow: () => void; users: number }

export class SessionWorkspaces {
  readonly #deps: Omit<WorkspacesDeps, 'starts'>
  readonly #starts: Scoped | undefined
  readonly #held = new Map<string, Held>()

  constructor({ starts, ...deps }: WorkspacesDeps) {
    this.#deps = deps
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
    for (const held of this.#held.values()) held.driver.cameBack()
  }

  #create(scope: string, tenant: TenantId): Held {
    const starts = this.#starts
    const driver = new SessionDriver({
      ...this.#deps,
      tenant,
      ...(starts === undefined
        ? {}
        : {
            newPlace: () => starts.newPlace(scope),
            together: (...asked) => starts.together(scope, ...asked),
            leftOut: (...told) => starts.leftOut(scope, ...told),
          }),
    })
    driver.loadList()
    // A window out of sight reads nothing: it reads once when the person is back.
    const unfollow = followList(this.#deps.client, tenant, () => {
      if (document.visibilityState === 'visible') driver.listChanged()
    })
    const held = { driver, unfollow, users: 0 }
    this.#held.set(scope, held)
    return held
  }
}
