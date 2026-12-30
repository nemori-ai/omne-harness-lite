import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import {
  loginStateCodec,
  type AccountId,
  type LoginStateId,
  type TenantId,
} from '@omne-harness/legal-identity'

export type Caller = Readonly<{
  account: AccountId
  login: LoginStateId
  loginText: string
  tenant: TenantId
  /** Who the person gave this login to; absent for a login of their own. */
  delegate?: string
}>

export const LOGIN_WORK_OWNER = 'identity-login'
/**
 * The work of a login given to another: the login, a slash and the name.
 * It has its own owner, so a place that acts for a person's login does not take it for one.
 */
export const DELEGATE_WORK_OWNER = 'identity-delegate'

export const workOf = ({ loginText, delegate }: Pick<Caller, 'loginText' | 'delegate'>) =>
  delegate === undefined
    ? { owner: LOGIN_WORK_OWNER, work: loginText }
    : { owner: DELEGATE_WORK_OWNER, work: `${loginText}/${delegate}` }

export function loginIdentityOf(caller: Caller): LoginIdentity {
  return Object.freeze({ ...caller }) as unknown as LoginIdentity
}

export function callerOf(login: LoginIdentity): Caller {
  return login as unknown as Caller
}

export function principalOf(principal: ActingForTenantPrincipal): Principal {
  return principal as unknown as Principal
}

export type Acting = Readonly<{ login: LoginStateId; actingTenant: TenantId }>

export function actingOf(principal: Principal): Acting {
  const acting = principal as unknown as ActingForTenantPrincipal
  const login = loginStateCodec.parse(acting.work.work)
  if (!login.ok) throw new TypeError('identity-access: the principal was not issued by actFor')
  return { login: login.value, actingTenant: acting.tenant }
}

export function loginTextOf(login: LoginStateId): string {
  const encoded = loginStateCodec.encode(login)
  if (!encoded.ok) throw new TypeError('identity-access: login is not a minted LoginStateId')
  return encoded.value
}
