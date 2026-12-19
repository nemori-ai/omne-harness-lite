import type { BrowserCookie, TenantIdentityKeep } from '@omne-harness/browser'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SecretBindingKey, SecretListCursor } from '@omne-harness/settings'
import {
  attemptOn,
  custodyTextOf,
  textOfCustody,
  type TrustedCustody,
} from '../secret-custody/trusted.ts'
import { REMEMBERED_OWNER } from './remembered-secrets.ts'

/** What the browser keeps of the login state a tenant's sessions share: the cookies of one domain per entry. */
export const IDENTITY_PURPOSE = 'browser-tenant-identity'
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

/** One tenant's kept login state in the secret custody; a domain too large for one entry is not kept. */
export function keptTenantIdentity(
  custody: () => TrustedCustody | undefined,
  tenant: TenantId,
  log: (line: string) => void,
): TenantIdentityKeep {
  const scope = { layer: 'tenant', tenant } as const
  const bindingOf = (domain: string): SecretBindingKey => ({
    scope,
    target: { owner: REMEMBERED_OWNER, key: domain },
    purpose: IDENTITY_PURPOSE,
  })
  const attempt = attemptOn(custody)
  async function domains(): Promise<readonly string[] | 'unavailable'> {
    const found: string[] = []
    let after: SecretListCursor | null = null
    do {
      const page = attempt(store => store.list(scope, after, LIST_PAGE), 'unavailable' as const)
      if (typeof page === 'string') return 'unavailable'
      for (const { target, purpose } of page.entries)
        if (target.owner === REMEMBERED_OWNER && purpose === IDENTITY_PURPOSE)
          found.push(target.key)
      after = page.next
    } while (after !== null)
    return found
  }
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
    async clear() {
      const kept = await domains()
      if (kept === 'unavailable') return kept
      for (const domain of kept) {
        const removed = attempt(store => store.unbind(bindingOf(domain)), 'away')
        if (removed !== 'removed' && removed !== 'absent') return 'unavailable'
      }
      return 'cleared'
    },
    lost: reason => log(`the login state changed since it was last kept is lost: ${reason}`),
  }
}
