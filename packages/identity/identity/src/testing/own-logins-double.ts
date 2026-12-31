import { accountEquals, loginStateCodec, type AccountId } from '@omne-harness/legal-identity'
import type { Instant } from '@omne-harness/utc-instant'
import { isDelegateName, type IdentityGovernance } from '../governance.ts'
import type { LoginTermsSource } from '../operations.ts'
import { deadlinesFrom, recordLogin } from './double.ts'
import {
  field,
  isLive,
  type DoubleCheck,
  type IdentityRecords,
  type LoginRecord,
  type TimeBasis,
  type Unavailable,
} from './records.ts'

type Deps = Readonly<{
  begin(): Promise<TimeBasis>
  caller(
    input: unknown,
    now: Instant,
    acting: boolean,
  ):
    | Readonly<{ kind: 'caller'; record: LoginRecord; account: AccountId }>
    | typeof DENIED
    | Unavailable
  records: IdentityRecords
  off(check: DoubleCheck): boolean
  loginTerms: LoginTermsSource
}>

const DENIED = Object.freeze({ kind: 'denied' as const })
const NOT_VISIBLE = Object.freeze({ kind: 'not-visible' as const })
const NO_CHANGE = Object.freeze({ kind: 'no-change' as const })
const SUCCEEDED = Object.freeze({ kind: 'succeeded' as const })

export function ownLogins(deps: Deps): Pick<IdentityGovernance, 'delegateLogin' | 'revokeLogin'> {
  const delegateLogin: IdentityGovernance['delegateLogin'] = async input => {
    const time = await deps.begin()
    if (time.kind !== 'read') return time
    const who = deps.caller(input, time.instant, false)
    if (who.kind !== 'caller') return who
    const delegate = field(input, 'delegate')
    if (!isDelegateName(delegate)) return DENIED
    const deadlines = await deadlinesFrom(time.instant, deps.loginTerms)
    if (deadlines.kind !== 'read') return deadlines
    const { login, loginProof } = recordLogin(deps.records, deadlines, {
      account: who.account,
      issuedAt: time.instant,
      selection: who.record.selection,
      delegate,
    })
    return Object.freeze({
      kind: 'succeeded',
      login,
      tenant: who.record.selection,
      issuedAt: time.instant,
      loginProof,
    })
  }

  const revokeLogin: IdentityGovernance['revokeLogin'] = async input => {
    const time = await deps.begin()
    if (time.kind !== 'read') return time
    const who = deps.caller(input, time.instant, false)
    if (who.kind !== 'caller') return who
    const target = field(input, 'target')
    const encoded =
      typeof target === 'object' && target !== null
        ? loginStateCodec.encode(target as never)
        : undefined
    const found = encoded?.ok === true ? deps.records.loginsById.get(encoded.value) : undefined
    if (found === undefined) return NOT_VISIBLE
    if (!accountEquals(found.account, who.account))
      return deps.off('uniform-not-visible') ? DENIED : NOT_VISIBLE
    if (!isLive(found, time.instant)) return NO_CHANGE
    found.revoked = true
    return SUCCEEDED
  }

  return { delegateLogin, revokeLogin }
}
