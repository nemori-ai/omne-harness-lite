import type { ProtocolKey } from './contribution.ts'

/** One operation of a protocol, done inside the server for a person identified earlier. */
export type InProcessCall = Readonly<{
  protocol: ProtocolKey
  operation: string
  /** The body as the operation's contract types it; the entry writes and reads it back at its revision. */
  body: unknown
  login: string
  tenant: string
  /** Stands as the message id: the same id again is recalled by the operation, not done twice. */
  id: string
}>

/** One operation of a protocol, done inside the server on a caller token: who acts is the login the host sealed into the token, as a call from a client by that login. */
export type CredentialedCall = Readonly<{
  protocol: ProtocolKey
  operation: string
  body: unknown
  token: string
  tenant: string
  id: string
}>

/** A caller the host handed a lender of a port: the principal of that call and the tenant it acted for. */
export type CallerToKeep = Readonly<{ principal: unknown; tenant: string }>

export type NotExecuted = 'not-mounted' | 'not-offered' | 'conflict' | 'unavailable'

export type InProcessAnswer =
  | Readonly<{ kind: 'answered'; outcome: string; body: unknown }>
  | Readonly<{ kind: 'not-executed'; reason: NotExecuted }>
