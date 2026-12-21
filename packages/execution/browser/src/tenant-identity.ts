import type { BrowserCookie, BrowserDriver, ScopeKey, Timers } from './backend.ts'
import { quietly } from './process.ts'

/** The browser's name for the tenant's identity; a session's is `session:<scope>`, so the two never meet. */
export const TENANT_IDENTITY = 'tenant'
export const sessionIdentity = (scope: ScopeKey): string => `session:${scope}`

export const QUIET_MS = 2_000

/** Where the tenant's identity is kept between browser processes: one entry per cookie domain. */
export interface TenantIdentityKeep {
  load(): Promise<ReadonlyMap<string, readonly BrowserCookie[]> | 'unavailable'>
  put(domain: string, cookies: readonly BrowserCookie[]): Promise<void>
  remove(domain: string): Promise<void>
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

/** The tenant's identity in one browser process: brought in before its first tab, kept after each quiet change and
 * before the process stops, cleared on request. Loading, keeping and clearing happen one after another. */
export class TenantIdentity {
  #driver: BrowserDriver | undefined
  #epoch = 0
  #loaded: Promise<'ready' | 'unavailable'> | undefined
  #kept = new Map<string, string>()
  #dirty = false
  #quiet: (() => void) | undefined
  #order: Promise<unknown> = Promise.resolve()
  readonly #keep: TenantIdentityKeep
  readonly #timers: Timers

  constructor(keep: TenantIdentityKeep, timers: Timers) {
    this.#keep = keep
    this.#timers = timers
  }

  #next<T>(work: () => Promise<T>): Promise<T> {
    const done = this.#order.then(work)
    this.#order = quietly(done)
    return done
  }

  ready(driver: BrowserDriver): Promise<'ready' | 'unavailable'> {
    if (this.#driver !== driver) {
      this.ended()
      this.#driver = driver
      driver.onCookies(identity => {
        if (identity === TENANT_IDENTITY && this.#driver === driver) this.#changed()
      })
    }
    if (this.#loaded !== undefined) return this.#loaded
    const epoch = this.#epoch
    const loaded = this.#next(async () => {
      if (this.#epoch !== epoch || this.#driver !== driver) return 'unavailable' as const
      const kept = await this.#keep.load().catch(() => 'unavailable' as const)
      if (this.#epoch !== epoch || this.#driver !== driver) return 'unavailable' as const
      const brought =
        kept !== 'unavailable' &&
        (await driver.import(TENANT_IDENTITY, [...kept.values()].flat()).then(
          () => true,
          () => false,
        ))
      if (this.#epoch !== epoch || this.#driver !== driver) return 'unavailable' as const
      if (kept === 'unavailable' || !brought) {
        this.#loaded = undefined
        return 'unavailable' as const
      }
      this.#kept = new Map([...kept].map(([domain, cookies]) => [domain, keyOf(cookies)]))
      return 'ready' as const
    })
    this.#loaded = loaded
    return loaded
  }

  #changed(): void {
    this.#dirty = true
    this.#quiet?.()
    this.#quiet = this.#timers.after(QUIET_MS, () => {
      this.#quiet = undefined
      void this.keep()
    })
  }

  keep(): Promise<void> {
    this.#quiet?.()
    this.#quiet = undefined
    return this.#next(async () => {
      const driver = this.#driver
      const epoch = this.#epoch
      if (!this.#dirty || driver === undefined) return
      this.#dirty = false
      try {
        const now = byDomain(await driver.export(TENANT_IDENTITY))
        if (this.#epoch !== epoch || this.#driver !== driver) return
        for (const [domain, cookies] of now) {
          const key = keyOf(cookies)
          if (this.#kept.get(domain) === key) continue
          await this.#keep.put(domain, cookies)
          if (this.#epoch !== epoch || this.#driver !== driver) return
          this.#kept.set(domain, key)
        }
        for (const domain of [...this.#kept.keys()].filter(each => !now.has(each))) {
          await this.#keep.remove(domain)
          if (this.#epoch !== epoch || this.#driver !== driver) return
          this.#kept.delete(domain)
        }
      } catch (error) {
        if (this.#epoch === epoch && this.#driver === driver) this.#dirty = true
        this.#keep.lost(error instanceof Error ? error.message : String(error))
      }
    })
  }

  ended(): void {
    this.#quiet?.()
    this.#quiet = undefined
    this.#epoch += 1
    this.#driver = undefined
    this.#loaded = undefined
    this.#kept = new Map()
    this.#dirty = false
  }

  /** Every kept entry of the tenant goes, and so does the identity in a running browser. */
  clear(): Promise<'cleared' | 'unavailable'> {
    this.#quiet?.()
    this.#quiet = undefined
    this.#epoch += 1
    this.#loaded = undefined
    const epoch = this.#epoch
    return this.#next(async () => {
      this.#dirty = false
      const cleared = await this.#keep.clear().catch(() => 'unavailable' as const)
      if (cleared === 'unavailable') return cleared
      const driver = this.#driver
      if (driver !== undefined) await quietly(driver.forget(TENANT_IDENTITY))
      if (this.#epoch === epoch) this.#kept = new Map()
      return cleared
    })
  }
}
