import {
  keptSites,
  type BrowserCookie,
  type BrowserStorage,
  type KeptSite,
  type TenantIdentityKeep,
} from '@omne-harness/browser'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SecretBindingKey, SecretListCursor } from '@omne-harness/settings'
import type { Instant } from '@omne-harness/utc-instant'
import {
  attemptOn,
  custodyTextOf,
  textOfCustody,
  type TrustedCustody,
} from '../secret-custody/trusted.ts'
import { REMEMBERED_OWNER } from './remembered-secrets.ts'

/** What the browser keeps of the login state a tenant's sessions share: the cookies of one domain per entry. */
export const IDENTITY_PURPOSE = 'browser-tenant-identity'
export const STORAGE_PURPOSE = 'browser-tenant-storage'
/** One entry per site somebody was on when its login state changed; the entry says when, its text nothing. */
export const USED_PURPOSE = 'browser-tenant-site-used'
const USED = 'used'
const LIST_PAGE = 200

function cookiesOf(text: string | undefined): readonly BrowserCookie[] | undefined {
  try {
    const cookies: unknown = text === undefined ? undefined : JSON.parse(text)
    return Array.isArray(cookies) &&
      cookies.every(each => typeof each === 'object' && each !== null && 'name' in each)
      ? (cookies as BrowserCookie[])
      : undefined
  } catch {
    return undefined
  }
}

function storageOf(text: string | undefined): BrowserStorage | undefined {
  try {
    const parsed: unknown = text === undefined ? undefined : JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
    const items: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value !== 'string') return undefined
      items[key] = value
    }
    return items
  } catch {
    return undefined
  }
}

/** What is kept, by site: names and times alone, read without opening any value. */
export type KeptSites = Readonly<{
  sites(): Promise<readonly KeptSite<Instant>[] | 'unavailable'>
}>

/** One tenant's kept login state in the secret custody; a domain or origin too large for one entry is not kept. */
export function keptTenantIdentity(
  custody: () => TrustedCustody | undefined,
  tenant: TenantId,
  log: (line: string) => void,
  now: () => Instant | null = () => null,
): TenantIdentityKeep & KeptSites {
  const scope = { layer: 'tenant', tenant } as const
  const bindingOf = (domain: string): SecretBindingKey => ({
    scope,
    target: { owner: REMEMBERED_OWNER, key: domain },
    purpose: IDENTITY_PURPOSE,
  })
  const bindingFor = (purpose: string, key: string): SecretBindingKey => ({
    scope,
    target: { owner: REMEMBERED_OWNER, key },
    purpose,
  })
  const attempt = attemptOn(custody)
  async function entriesOf(
    purpose: string,
  ): Promise<ReadonlyMap<string, Instant | null> | 'unavailable'> {
    const found = new Map<string, Instant | null>()
    let after: SecretListCursor | null = null
    do {
      const page = attempt(store => store.list(scope, after, LIST_PAGE), 'unavailable' as const)
      if (typeof page === 'string') return 'unavailable'
      for (const { target, purpose: each, presence } of page.entries)
        if (target.owner === REMEMBERED_OWNER && each === purpose)
          found.set(target.key, presence.kind === 'bound' ? presence.configuredAt : null)
      after = page.next
    } while (after !== null)
    return found
  }
  const keysOf = async (purpose: string) => {
    const found = await entriesOf(purpose)
    return found === 'unavailable' ? found : [...found.keys()]
  }
  const domains = () => keysOf(IDENTITY_PURPOSE)
  const origins = () => keysOf(STORAGE_PURPOSE)
  return {
    async load() {
      const kept = await domains()
      if (kept === 'unavailable') return kept
      const loaded = new Map<string, readonly BrowserCookie[]>()
      for (const domain of kept) {
        const used = attempt(store => store.use(bindingOf(domain)), 'unavailable' as const)
        if (used === 'unavailable') return used
        const cookies = cookiesOf(typeof used === 'object' ? textOfCustody(used.value) : undefined)
        if (cookies === undefined) log(`the kept login state of ${domain} cannot be read`)
        else loaded.set(domain, cookies)
      }
      return loaded
    },
    async put(domain, cookies) {
      const text = custodyTextOf(JSON.stringify(cookies))
      if (!text.ok) return void log(`the login state of ${domain} is not kept: ${text.reason}`)
      const written = attempt(store => store.bind(bindingOf(domain), text.value, null), 'away')
      if (written !== 'written') throw new Error(`the login state of ${domain}: ${written}`)
    },
    async remove(domain) {
      const removed = attempt(store => store.unbind(bindingOf(domain)), 'away')
      if (removed !== 'removed' && removed !== 'absent')
        throw new Error(`the login state of ${domain} stays: ${removed}`)
    },
    async loadStorage() {
      const kept = await origins()
      if (kept === 'unavailable') return kept
      const loaded = new Map<string, BrowserStorage>()
      for (const origin of kept) {
        const used = attempt(
          store => store.use(bindingFor(STORAGE_PURPOSE, origin)),
          'unavailable' as const,
        )
        if (used === 'unavailable') return used
        const items = storageOf(typeof used === 'object' ? textOfCustody(used.value) : undefined)
        if (items === undefined) log(`the kept site storage of ${origin} cannot be read`)
        else loaded.set(origin, items)
      }
      return loaded
    },
    async putStorage(origin, items) {
      const text = custodyTextOf(JSON.stringify(items))
      if (!text.ok) return void log(`the site storage of ${origin} is not kept: ${text.reason}`)
      const written = attempt(
        store => store.bind(bindingFor(STORAGE_PURPOSE, origin), text.value, null),
        'away',
      )
      if (written !== 'written') throw new Error(`the site storage of ${origin}: ${written}`)
    },
    async removeStorage(origin) {
      const removed = attempt(store => store.unbind(bindingFor(STORAGE_PURPOSE, origin)), 'away')
      if (removed !== 'removed' && removed !== 'absent')
        throw new Error(`the site storage of ${origin} stays: ${removed}`)
    },
    async markUsed(site) {
      const text = custodyTextOf(USED)
      if (!text.ok) return
      const written = attempt(
        store => store.bind(bindingFor(USED_PURPOSE, site), text.value, now()),
        'away',
      )
      if (written !== 'written') throw new Error(`the use of ${site}: ${written}`)
    },
    async unmarkUsed(site) {
      const removed = attempt(store => store.unbind(bindingFor(USED_PURPOSE, site)), 'away')
      if (removed !== 'removed' && removed !== 'absent')
        throw new Error(`the use of ${site} stays: ${removed}`)
    },
    async sites() {
      const [kept, stored, used] = await Promise.all([
        domains(),
        origins(),
        entriesOf(USED_PURPOSE),
      ])
      if (kept === 'unavailable' || stored === 'unavailable' || used === 'unavailable')
        return 'unavailable'
      return keptSites({ domains: kept, origins: stored, used })
    },
    async clear() {
      const kept = await domains()
      if (kept === 'unavailable') return kept
      const stored = await origins()
      if (stored === 'unavailable') return stored
      const used = await keysOf(USED_PURPOSE)
      if (used === 'unavailable') return used
      for (const domain of kept) {
        const removed = attempt(store => store.unbind(bindingOf(domain)), 'away')
        if (removed !== 'removed' && removed !== 'absent') return 'unavailable'
      }
      for (const origin of stored) {
        const removed = attempt(store => store.unbind(bindingFor(STORAGE_PURPOSE, origin)), 'away')
        if (removed !== 'removed' && removed !== 'absent') return 'unavailable'
      }
      for (const site of used) {
        const removed = attempt(store => store.unbind(bindingFor(USED_PURPOSE, site)), 'away')
        if (removed !== 'removed' && removed !== 'absent') return 'unavailable'
      }
      return 'cleared'
    },
    lost: reason => log(`the login state changed since it was last kept is lost: ${reason}`),
  }
}
