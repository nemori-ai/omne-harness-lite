import { createHmac, timingSafeEqual } from 'node:crypto'
import type { CallerTokens, LoginResult } from '@omne-harness/access-cordis-contract'
import type { PrincipalVerifier } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import { ENTRY_COMPONENT } from './access-identity.ts'
import { LOGIN_WORK_OWNER } from './caller.ts'

export type CallerTokenDependencies = Readonly<{
  verifier: PrincipalVerifier
  key: () => Uint8Array | undefined
  resume: (loginText: string, tenant: string) => Promise<LoginResult>
  checkLogin?: (loginText: string) => Promise<'valid' | 'denied' | 'unavailable'>
}>

const VERSION = 'ct1'
const DENIED = Object.freeze({ outcome: 'denied' as const })
const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })

const sealOf = (key: Uint8Array, payload: string): Buffer =>
  createHmac('sha256', key).update(`${VERSION}.${payload}`).digest()

/** The login and tenant sealed in a token, when this key sealed it. */
function opened(key: Uint8Array, token: string): readonly [string, string] | undefined {
  const parts = token.split('.')
  if (parts.length !== 3 || parts[0] !== VERSION) return undefined
  const [, payload = '', given = ''] = parts
  const seal = Buffer.from(given, 'base64url')
  const expected = sealOf(key, payload)
  if (seal.length !== expected.length || !timingSafeEqual(seal, expected)) return undefined
  // A payload the seal matches was written by `keep` with this key: it is the pair `keep` wrote.
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as [string, string]
}

/** Seals the login and tenant of a principal the entry issued, so a port's lender can call as that caller later. */
// The pair is the one a member of this server records and calls in process with; sealed, a holder cannot forge it.
export function createCallerTokens(deps: CallerTokenDependencies): CallerTokens {
  const { verifier, key, resume } = deps
  return {
    async keep(principal, tenant) {
      const sealing = key()
      if (sealing === undefined) return UNAVAILABLE
      let verified
      try {
        verified = await verifier.verify(principal)
      } catch {
        return UNAVAILABLE
      }
      if (verified.kind === 'unavailable') return UNAVAILABLE
      if (verified.kind === 'rejected') return DENIED
      const acting = verified.principal
      if (
        acting.kind !== 'acting-for-tenant' ||
        acting.actor.component !== ENTRY_COMPONENT ||
        acting.work.owner !== LOGIN_WORK_OWNER
      )
        return DENIED
      const text = tenantCodec.encode(acting.tenant)
      if (!text.ok || text.value !== tenant) return DENIED
      const payload = Buffer.from(JSON.stringify([acting.work.work, tenant])).toString('base64url')
      return {
        outcome: 'kept',
        token: `${VERSION}.${payload}.${sealOf(sealing, payload).toString('base64url')}`,
      }
    },
    async identify(token, tenant) {
      const sealing = key()
      if (sealing === undefined) return UNAVAILABLE
      const pair = opened(sealing, token)
      if (pair === undefined || pair[1] !== tenant) return DENIED
      if (deps.checkLogin !== undefined) {
        let standing: 'valid' | 'denied' | 'unavailable'
        try {
          standing = await deps.checkLogin(pair[0])
        } catch {
          return UNAVAILABLE
        }
        if (standing === 'unavailable') return UNAVAILABLE
        if (standing === 'denied') return DENIED
      }
      return resume(pair[0], tenant)
    },
  }
}
