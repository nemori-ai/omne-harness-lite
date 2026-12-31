import { isDelegateName, type IdentityGovernance } from '@omne-harness/identity'
import { loginStateCodec, tenantCodec } from '@omne-harness/legal-identity'
import { encodeDuration, encodeInstant, type Instant } from '@omne-harness/utc-instant'
import { addDuration } from './deadline.ts'
import { newDelegateProof, type IdentifierSource } from './identifiers.ts'
import { unavailable, type TermsBasis, type Unavailable } from './result.ts'
import { OPERATIONS, type GovernanceFacts, type GovernanceReply } from './worker/schema.ts'

type Begun = Readonly<{ kind: 'begun'; login: string; now: Instant; nowKey: string }>
type Deps = Readonly<{
  begin(request: unknown): Promise<Begun | Unavailable | typeof DENIED>
  write(
    operation: string,
    facts: GovernanceFacts,
  ): Promise<Readonly<{ kind: 'written'; reply: GovernanceReply }> | Unavailable>
  malformed(): never
  readTerms(): Promise<TermsBasis>
  identifiers: IdentifierSource
}>

const DENIED = Object.freeze({ kind: 'denied' as const })
const NOT_VISIBLE = Object.freeze({ kind: 'not-visible' as const })
const NO_CHANGE = Object.freeze({ kind: 'no-change' as const })
const SUCCEEDED = Object.freeze({ kind: 'succeeded' as const })

function targetOf(request: unknown): string | null {
  const { target } = request as { target?: unknown }
  if (typeof target !== 'object' || target === null) return null
  try {
    const encoded = loginStateCodec.encode(target as never)
    return encoded.ok ? encoded.value : null
  } catch {
    return null
  }
}

/** What a login does with the logins of its account: gives one to another by a name, and ends one. */
export function ownLogins(deps: Deps): Pick<IdentityGovernance, 'delegateLogin' | 'revokeLogin'> {
  const delegateLogin: IdentityGovernance['delegateLogin'] = async request => {
    const begun = await deps.begin(request)
    if (begun.kind !== 'begun') return begun
    const { delegate } = request as { delegate?: unknown }
    if (!isDelegateName(delegate)) return DENIED
    const lifetimes = await deps.readTerms()
    if (lifetimes.kind !== 'read') return lifetimes
    const { maxLifetime, idlePeriod } = lifetimes.terms
    const maxDeadline = addDuration(begun.now, maxLifetime)
    const idleDeadline = addDuration(begun.now, idlePeriod)
    if (maxDeadline === undefined || idleDeadline === undefined)
      return unavailable('deadline-out-of-range')
    const minted = deps.identifiers.login()
    const proof = newDelegateProof(delegate)
    const written = await deps.write(OPERATIONS.delegateLogin, {
      kind: 'delegate-login',
      login: begun.login,
      nowKey: begun.nowKey,
      delegated: minted.text,
      proofDigest: proof.digest,
      issuedAt: encodeInstant(begun.now),
      maxDeadline: encodeInstant(maxDeadline),
      idleDeadline: encodeInstant(idleDeadline),
      maxLifetime: encodeDuration(maxLifetime),
      idlePeriod: encodeDuration(idlePeriod),
    })
    if (written.kind !== 'written') return written
    if (written.reply.outcome === 'denied') return DENIED
    const tenant = tenantCodec.parse(written.reply['tenantText'] ?? '')
    if (written.reply.outcome !== 'succeeded' || !tenant.ok) return deps.malformed()
    return Object.freeze({
      kind: 'succeeded',
      login: minted,
      tenant: tenant.value,
      issuedAt: begun.now,
      loginProof: proof.proof,
    })
  }

  const revokeLogin: IdentityGovernance['revokeLogin'] = async request => {
    const begun = await deps.begin(request)
    if (begun.kind !== 'begun') return begun
    const written = await deps.write(OPERATIONS.revokeLogin, {
      kind: 'revoke-login',
      login: begun.login,
      nowKey: begun.nowKey,
      target: targetOf(request),
      revokedAt: encodeInstant(begun.now),
    })
    if (written.kind !== 'written') return written
    switch (written.reply.outcome) {
      case 'succeeded':
        return SUCCEEDED
      case 'no-change':
        return NO_CHANGE
      case 'denied':
        return DENIED
      case 'not-visible':
        return NOT_VISIBLE
      default:
        return deps.malformed()
    }
  }

  return { delegateLogin, revokeLogin }
}
