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
import { siteOf } from './sites.ts'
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
  markUsed(site: string): Promise<void>
  unmarkUsed(site: string): Promise<void>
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

export type IdentityWatch = Readonly<{
  attended(): Promise<readonly string[]>
  kept(): void
}>
type KeptPart<V> = Readonly<{
  kept: Map<string, string>
  keyOf: (value: V) => string
  put: (name: string, value: V) => Promise<void>
  remove: (name: string) => Promise<void>
  current: () => boolean
  attended: (site: string) => boolean
}>
const UNWATCHED: IdentityWatch = { attended: async () => [], kept: () => undefined }

/** The tenant's identity in one browser process; which result still counts is `stepIdentity`'s. */
export class TenantIdentity {
  #state: IdentityState<BrowserDriver> = identityStart()
  #loaded: Promise<'ready' | 'unavailable'> | undefined
  #kept = new Map<string, string>()
  #keptStorage = new Map<string, string>()
  #quiet: (() => void) | undefined
  #order: Promise<unknown> = Promise.resolve()
  #attendedSinceExport = new Set<string>()
  #noting: Promise<unknown> = Promise.resolve()
  readonly #keep: TenantIdentityKeep
  readonly #timers: Timers
  readonly #watch: IdentityWatch

  constructor(keep: TenantIdentityKeep, timers: Timers, watch: IdentityWatch = UNWATCHED) {
    this.#keep = keep
    this.#timers = timers
    this.#watch = watch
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
    if (this.#state.inPlace) return true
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
    const seen = this.#watch.attended().then(pages => {
      for (const page of pages) this.#attendedSinceExport.add(siteOf(page))
    })
    this.#noting = quietly(Promise.all([this.#noting, quietly(seen)]))
    this.#keepSoon()
  }

  #keepSoon(): void {
    this.#quiet?.()
    this.#quiet = this.#timers.after(QUIET_MS, () => {
      this.#quiet = undefined
      void this.keep()
    })
  }

  /** An entry counts as kept once its site is marked too. */
  async #sync<V>(now: ReadonlyMap<string, V>, part: KeptPart<V>) {
    const gone: string[] = []
    let put = 0
    for (const [name, value] of now) {
      if (!part.current()) break
      const key = part.keyOf(value)
      if (part.kept.get(name) === key) continue
      await part.put(name, value)
      if (part.attended(siteOf(name))) await this.#keep.markUsed(siteOf(name))
      if (part.current()) part.kept.set(name, key)
      put += 1
    }
    for (const name of [...part.kept.keys()].filter(each => !now.has(each))) {
      if (!part.current()) break
      await part.remove(name)
      if (part.current()) part.kept.delete(name)
      gone.push(name)
    }
    return { put, gone }
  }

  keep(): Promise<void> {
    this.#hush()
    return this.#next(async () => {
      const effect = this.#apply({ kind: 'keep' })
      if (effect.do !== 'export') return
      const { epoch, driver } = effect
      await this.#noting
      const covered = this.#attendedSinceExport
      this.#attendedSinceExport = new Set()
      const notKept = () => {
        if (this.#state.driver !== driver) return
        for (const site of covered) this.#attendedSinceExport.add(site)
        this.#apply({ kind: 'not-kept', driver })
      }
      try {
        if (!(await this.#export(epoch, driver, covered))) notKept()
      } catch (error) {
        notKept()
        this.#keep.lost(error instanceof Error ? error.message : String(error))
      }
    })
  }

  async #export(epoch: number, driver: BrowserDriver, covered: ReadonlySet<string>) {
    const keep = this.#keep
    const current = () => this.#current(epoch, driver)
    const attended = (site: string) => covered.has(site) || this.#attendedSinceExport.has(site)
    const live = byDomain(await driver.export(TENANT_IDENTITY))
    await this.#noting
    const cookies = await this.#sync(live, {
      attended,
      kept: this.#kept,
      keyOf,
      put: (domain, now) => keep.put(domain, now),
      remove: domain => keep.remove(domain),
      current,
    })
    if (!current()) return false
    const exported = await driver.exportStorage(TENANT_IDENTITY)
    await this.#noting
    const stored = await this.#sync(new Map(exported.map(each => [each.origin, each.items])), {
      attended,
      kept: this.#keptStorage,
      keyOf: storageKeyOf,
      put: (origin, now) => keep.putStorage(origin, now),
      remove: origin => keep.removeStorage(origin),
      current,
    })
    if (!current()) return false
    const still = new Set([...this.#kept.keys(), ...this.#keptStorage.keys()].map(siteOf))
    for (const site of new Set([...cookies.gone, ...stored.gone].map(siteOf)))
      if (!still.has(site)) await keep.unmarkUsed(site)
    if ([cookies, stored].some(each => each.put + each.gone.length > 0)) this.#watch.kept()
    return true
  }

  ended(): void {
    this.#hush()
    this.#attendedSinceExport.clear()
    this.#apply({ kind: 'ended' })
  }

  /** Every kept entry goes, and the identity in a running browser; or neither, and what waits is still written. */
  clear(): Promise<'cleared' | 'unavailable'> {
    this.#hush()
    this.#apply({ kind: 'clear' })
    const { epoch } = this.#state
    return this.#next(async () => {
      const cleared = await this.#keep.clear().catch(() => 'unavailable' as const)
      if (cleared === 'unavailable') {
        if (this.#state.dirty) this.#keepSoon()
        return cleared
      }
      this.#attendedSinceExport.clear()
      const driver = this.#state.driver
      if (driver !== null) await quietly(driver.forget(TENANT_IDENTITY))
      this.#apply({ kind: 'cleared' })
      if (this.#state.epoch === epoch) {
        this.#kept = new Map()
        this.#keptStorage = new Map()
      }
      this.#watch.kept()
      return cleared
    })
  }
}
