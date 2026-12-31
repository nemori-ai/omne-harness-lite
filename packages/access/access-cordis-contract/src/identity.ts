import type { LoginIdentity, Principal } from './contribution.ts'

export type IdentityFailure = { readonly outcome: 'denied' | 'basis-unavailable' }

export type LoginResult =
  | {
      readonly outcome: 'identified'
      readonly login: LoginIdentity
      /** The login was given to another to act with: it calls only the operations that say they are delegable. */
      readonly delegated?: true
    }
  | IdentityFailure

/** A caller token: the login and tenant the host recognised, sealed so that only this host makes and reads it. */
export type KeptCaller = { readonly outcome: 'kept'; readonly token: string } | IdentityFailure

export type ActForResult =
  | { readonly outcome: 'issued'; readonly principal: Principal }
  | IdentityFailure

export type AccessIdentity = {
  readonly identifyLogin: (proof: string) => Promise<LoginResult>
  readonly actFor: (login: LoginIdentity, tenant: string) => Promise<ActForResult>
  /** The login a member of this server recorded when it identified the person, for the tenant they acted for. */
  readonly resumeLogin: (login: string, tenant: string) => Promise<LoginResult>
  readonly reportAccess: (login: LoginIdentity) => Promise<void>
}

/** Caller tokens: the caller a port was opened for, sealed for the port's lender, and the login a token stands for. */
export type CallerTokens = {
  /** Seals the login a principal this host issued for the tenant stands for; any other principal is denied. */
  readonly keep: (principal: unknown, tenant: string) => Promise<KeptCaller>
  /** The login a caller token stands for, when this host sealed it for this tenant. */
  readonly identify: (token: string, tenant: string) => Promise<LoginResult>
}
