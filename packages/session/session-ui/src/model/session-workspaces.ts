import type { TenantId } from '@omne-harness/public-contract'
import { SessionDriver, type SessionDriverDeps } from './session-driver.ts'

export type SessionLease = Readonly<{ driver: SessionDriver; release: () => void }>

type WorkspacesDeps = Omit<SessionDriverDeps, 'tenant' | 'newPlace'> &
  Readonly<{ newPlace?: (scope: string) => ReturnType<NonNullable<SessionDriverDeps['newPlace']>> }>

type Held = { readonly driver: SessionDriver; users: number }

export class SessionWorkspaces {
  readonly #deps: Omit<WorkspacesDeps, 'newPlace'>
  readonly #newPlace: NonNullable<WorkspacesDeps['newPlace']>
  readonly #held = new Map<string, Held>()

  constructor({ newPlace = () => undefined, ...deps }: WorkspacesDeps) {
    this.#deps = deps
    this.#newPlace = newPlace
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
    const driver = new SessionDriver({
      ...this.#deps,
      tenant,
      newPlace: () => this.#newPlace(scope),
    })
    driver.loadList()
    const held = { driver, users: 0 }
    this.#held.set(scope, held)
    return held
  }
}
