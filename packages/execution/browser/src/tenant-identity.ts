import type {
  BrowserCookie,
  BrowserDriver,
  BrowserStorage,
  BrowserStorageOrigin,
  ScopeKey,
  Timers,
} from './backend.ts'
import {
  identityStart,
  isCurrent,
  stepIdentity,
  type IdentityEffect,
  type IdentityEvent,
  type IdentityState,
} from './identity-epoch.ts'
import { quietly } from './process.ts'
import { storageKeyOf } from './storage.ts'

/** The browser's name for the tenant's identity; a session's is `session:<scope>`, so the two never meet. */
export const TENANT_IDENTITY = 'tenant'
export const sessionIdentity = (scope: ScopeKey): string => `session:${scope}`

export const QUIET_MS = 2_000

/** Where the tenant's identity is kept between browser processes: one entry per cookie domain. */
export interface TenantIdentityKeep {
  load(): Promise<ReadonlyMap<string, readonly BrowserCookie[]> | 'unavailable'>
  put(domain: string, cookies: readonly BrowserCookie[]): Promise<void>
  remove(domain: string): Promise<void>
  loadStorage(): Promise<ReadonlyMap<string, BrowserStorage> | 'unavailable'>
  putStorage(origin: string, items: BrowserStorage): Promise<void>
  removeStorage(origin: string): Promise<void>
  clear(): Promise<'cleared' | 'unavailable'>
  /** The changes since the last export were not kept. */
  lost(reason: string): void
}

const keyOf = (cookies: readonly BrowserCookie[]): string =>
  JSON.stringify(
    [...cookies].sort((a, b) => `${a.name}\0${a.path}`.localeCompare(`${b.name}\0${b.path}`)),
  )

function byDomain(cookies: readonly BrowserCookie[]): Map<string, BrowserCookie[]> {
  const grouped = new Map<string, BrowserCookie[]>()
  for (const cookie of cookies)
    grouped.set(cookie.domain, [...(grouped.get(cookie.domain) ?? []), cookie])
  return grouped
}

/** The tenant's identity in one browser process; which result still counts is `stepIdentity`'s. */
export class TenantIdentity {
  #state: IdentityState<BrowserDriver> = identityStart()
  #loaded: Promise<'ready' | 'unavailable'> | undefined
  #kept = new Map<string, string>()
  #keptStorage = new Map<string, string>()
  #quiet: (() => void) | undefined
  #order: Promise<unknown> = Promise.resolve()
  readonly #keep: TenantIdentityKeep
  readonly #timers: Timers

  constructor(keep: TenantIdentityKeep, timers: Timers) {
    this.#keep = keep
    this.#timers = timers
  }

  #apply(event: IdentityEvent<BrowserDriver>): IdentityEffect<BrowserDriver> {
    const { state, effect } = stepIdentity(this.#state, event)
    if (state.epoch !== this.#state.epoch) {
      this.#loaded = undefined
      if (state.driver !== this.#state.driver || event.kind === 'ended') {
        this.#kept = new Map()
        this.#keptStorage = new Map()
      }
    }
    this.#state = state
    return effect
  }

  #current(epoch: number, driver: BrowserDriver | null): boolean {
    return isCurrent(this.#state, epoch, driver)
  }

  #next<T>(work: () => Promise<T>): Promise<T> {
    const done = this.#order.then(work)
    this.#order = quietly(done)
    return done
  }

  #hush(): void {
    this.#quiet?.()
    this.#quiet = undefined
  }

  ready(driver: BrowserDriver): Promise<'ready' | 'unavailable'> {
    if (this.#state.driver !== driver) this.#hush()
    const effect = this.#apply({ kind: 'ready', driver })
    if (effect.do !== 'load') return this.#loaded ?? Promise.resolve('unavailable')
    if (effect.watch) {
      driver.onCookies(identity => {
        if (identity === TENANT_IDENTITY) this.#changed(driver)
      })
      driver.onStorage(identity => {
        if (identity === TENANT_IDENTITY) this.#changed(driver)
      })
    }
    const loaded = this.#next(() => this.#load(effect.epoch, driver)).then(ok => {
      const settled = this.#apply({ kind: 'loaded', epoch: effect.epoch, driver, ok })
      return settled.do === 'settle' ? settled.answer : ('unavailable' as const)
    })
    this.#loaded = loaded
    return loaded
  }

  async #load(epoch: number, driver: BrowserDriver): Promise<boolean> {
    if (!this.#current(epoch, driver)) return false
    const kept = await this.#keep.load().catch(() => 'unavailable' as const)
    const stored = await this.#keep.loadStorage().catch(() => 'unavailable' as const)
    if (kept === 'unavailable' || stored === 'unavailable' || !this.#current(epoch, driver))
      return false
    const brought = await driver.import(TENANT_IDENTITY, [...kept.values()].flat()).then(
      () => true,
      () => false,
    )
    if (!brought || !this.#current(epoch, driver)) return false
    const origins: readonly BrowserStorageOrigin[] = [...stored].map(([origin, items]) => ({
      origin,
      items,
    }))
    const restored = await driver.importStorage(TENANT_IDENTITY, origins).then(
      () => true,
      () => false,
    )
    if (!restored || !this.#current(epoch, driver)) return false
    this.#kept = new Map([...kept].map(([domain, cookies]) => [domain, keyOf(cookies)]))
    this.#keptStorage = new Map([...stored].map(([origin, items]) => [origin, storageKeyOf(items)]))
    return true
  }

  #changed(driver: BrowserDriver): void {
    if (this.#apply({ kind: 'changed', driver }).do !== 'quiet') return
    this.#quiet?.()
    this.#quiet = this.#timers.after(QUIET_MS, () => {
      this.#quiet = undefined
      void this.keep()
    })
  }

  keep(): Promise<void> {
    this.#hush()
    return this.#next(async () => {
      const effect = this.#apply({ kind: 'keep' })
      if (effect.do !== 'export') return
      const { epoch, driver } = effect
      try {
        const now = byDomain(await driver.export(TENANT_IDENTITY))
        if (!this.#current(epoch, driver)) return
        for (const [domain, cookies] of now) {
          const key = keyOf(cookies)
          if (this.#kept.get(domain) === key) continue
          await this.#keep.put(domain, cookies)
          if (!this.#current(epoch, driver)) return
          this.#kept.set(domain, key)
        }
        for (const domain of [...this.#kept.keys()].filter(each => !now.has(each))) {
          await this.#keep.remove(domain)
          if (!this.#current(epoch, driver)) return
          this.#kept.delete(domain)
        }
        const origins = new Map(
          (await driver.exportStorage(TENANT_IDENTITY)).map(each => [each.origin, each.items]),
        )
        if (!this.#current(epoch, driver)) return
        for (const [origin, items] of origins) {
          const key = storageKeyOf(items)
          if (this.#keptStorage.get(origin) === key) continue
          await this.#keep.putStorage(origin, items)
          if (!this.#current(epoch, driver)) return
          this.#keptStorage.set(origin, key)
        }
        for (const origin of [...this.#keptStorage.keys()].filter(each => !origins.has(each))) {
          await this.#keep.removeStorage(origin)
          if (!this.#current(epoch, driver)) return
          this.#keptStorage.delete(origin)
        }
      } catch (error) {
        this.#apply({ kind: 'keep-failed', epoch, driver })
        this.#keep.lost(error instanceof Error ? error.message : String(error))
      }
    })
  }

  ended(): void {
    this.#hush()
    this.#apply({ kind: 'ended' })
  }

  /** Every kept entry of the tenant goes, and so does the identity in a running browser. */
  clear(): Promise<'cleared' | 'unavailable'> {
    this.#hush()
    const effect = this.#apply({ kind: 'clear' })
    const epoch = effect.do === 'clear' ? effect.epoch : this.#state.epoch
    return this.#next(async () => {
      const cleared = await this.#keep.clear().catch(() => 'unavailable' as const)
      if (cleared === 'unavailable') return cleared
      const driver = this.#state.driver
      if (driver !== null) await quietly(driver.forget(TENANT_IDENTITY))
      if (this.#state.epoch === epoch) {
        this.#kept = new Map()
        this.#keptStorage = new Map()
      }
      return cleared
    })
  }
}
