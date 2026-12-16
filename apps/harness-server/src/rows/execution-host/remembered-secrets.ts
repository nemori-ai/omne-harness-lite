import type { SecretAnswer } from '@omne-harness/browser'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SecretBindingKey, SecretListCursor } from '@omne-harness/settings'
import { secretReference } from '@omne-harness/tool-contract'
import {
  attemptOn,
  custodyTextOf,
  textOfCustody,
  type TrustedCustody,
} from '../secret-custody/trusted.ts'

/** What the browser declares as a trusted custodian: the values a tenant had it remember for a site. */
export const REMEMBERED_OWNER = 'browser'
export const REMEMBERED_PURPOSE = 'browser-remembered-secret'
export const REMEMBERED_KEEPER = 'browser'
const LIST_PAGE = 200
const NO_SECRET: SecretAnswer = { kind: 'refused', reason: 'no-secret' }

type Place = readonly [origin: string, name: string]
const bodyOf = (place: Place) => Buffer.from(JSON.stringify(place)).toString('base64url')
function placeOf(text: string): Place | undefined {
  try {
    const parts: unknown = JSON.parse(text)
    return Array.isArray(parts) &&
      parts.length === 2 &&
      typeof parts[0] === 'string' &&
      typeof parts[1] === 'string'
      ? [parts[0], parts[1]]
      : undefined
  } catch {
    return undefined
  }
}

export type RememberedName = Readonly<{ name: string; reference: string }>
export type RememberedSecrets = Readonly<{
  names(origin: string): Promise<readonly RememberedName[] | 'unavailable'>
  put(
    origin: string,
    name: string,
    text: string,
  ): Promise<'written' | 'not-written' | 'unconfirmed'>
  /** The value under the body of a reference, for an input whose frame is of this origin. */
  take(body: string, destination: string): Promise<SecretAnswer>
}>

/** One tenant's remembered values, one per site and field name. The tenant is the scope of every binding. */
export function rememberedSecrets(
  custody: () => TrustedCustody | undefined,
  tenant: TenantId,
): RememberedSecrets {
  const scope = { layer: 'tenant', tenant } as const
  const bindingOf = (place: Place): SecretBindingKey => ({
    scope,
    target: { owner: REMEMBERED_OWNER, key: JSON.stringify(place) },
    purpose: REMEMBERED_PURPOSE,
  })
  const attempt = attemptOn(custody)
  return {
    async names(origin) {
      const found: RememberedName[] = []
      let after: SecretListCursor | null = null
      do {
        const page = attempt(store => store.list(scope, after, LIST_PAGE), 'unavailable' as const)
        if (typeof page === 'string') return 'unavailable'
        for (const { target, purpose } of page.entries) {
          const place =
            target.owner === REMEMBERED_OWNER && purpose === REMEMBERED_PURPOSE
              ? placeOf(target.key)
              : undefined
          if (place?.[0] === origin)
            found.push({
              name: place[1],
              reference: secretReference({ keeper: REMEMBERED_KEEPER, body: bodyOf(place) }),
            })
        }
        after = page.next
      } while (after !== null)
      return found
    },
    async put(origin, name, text) {
      const secret = custodyTextOf(text)
      if (!secret.ok) return 'not-written'
      const written = attempt(
        store => store.bind(bindingOf([origin, name]), secret.value, null),
        'not-written' as const,
        'unconfirmed' as const,
      )
      return written === 'denied' ? 'not-written' : written
    },
    async take(body, destination) {
      const place = placeOf(Buffer.from(body, 'base64url').toString())
      if (place === undefined) return NO_SECRET
      if (place[0] !== destination) return { kind: 'refused', reason: 'wrong-destination' }
      const used = attempt(store => store.use(bindingOf(place)), 'unavailable' as const)
      const text = typeof used === 'object' ? textOfCustody(used.value) : undefined
      return text === undefined ? NO_SECRET : { kind: 'secret', text, remembered: true }
    },
  }
}
