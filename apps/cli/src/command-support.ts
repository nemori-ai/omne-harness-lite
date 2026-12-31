import {
  encodeTenantText,
  readTenantText,
  rejectionText,
  ruleCodec,
  type Rejection,
  type RuleValue,
  type TenantId,
} from '@omne-harness/public-contract'
import { sessionProtocol } from '@omne-harness/session-protocol'
import type { CliOutput, CommandEnvironment, ExitCode } from './cli-types.ts'
import { openLink, type Link } from './link.ts'
import { readLoginState, type LoginState } from './login-state.ts'
import { readSessionOwners } from './session-owners.ts'
import { ensureStateDirectory, resolveStateDirectory } from './state-directory.ts'

export const defaultServer = 'http://127.0.0.1:8787'
export const serverOption = '--server'
const hint = 'Run omne --help for usage.\n'
const serverRefused = 'omne: --server must be a loopback http address\n'
const invalidLogin = 'omne: login state is invalid\n'

export type Option = ReadonlyMap<string, string>

/** A request this end could not write: it says where the value is wrong and what is allowed. Nothing was sent. */
export function refusedRequest(command: string, rejection: Rejection): string {
  return `omne ${command}: ${rejectionText(rejection)}; not sent\n${hint}`
}

export function unrecognized(command: string): string {
  return `omne ${command}: unrecognized arguments\n${hint}`
}

export function missingOption(command: string, option: string): string {
  return `omne ${command}: missing ${option}\n${hint}`
}

export function usageError(output: CliOutput, message: string): ExitCode {
  output.stderr(message)
  return 2
}

export function localFailure(output: CliOutput, message: string): ExitCode {
  output.stderr(message)
  return 1
}

export function refusedServer(output: CliOutput): ExitCode {
  return usageError(output, serverRefused)
}

export function givenServer(values: Option, environment: CommandEnvironment): string | undefined {
  const fromEnvironment = environment.environmentServer
  return values.get(serverOption) ?? (fromEnvironment === '' ? undefined : fromEnvironment)
}

export function serverOf(
  values: Option,
  environment: CommandEnvironment,
):
  | { readonly kind: 'server'; readonly origin: string }
  | { readonly kind: 'invalid'; readonly message: string } {
  const given = givenServer(values, environment)
  if (given !== undefined) return { kind: 'server', origin: given }
  const local = environment.localServer?.() ?? { kind: 'none' }
  if (local.kind === 'invalid') return local
  return { kind: 'server', origin: local.kind === 'address' ? local.origin : defaultServer }
}

export function tenantOption(values: Option): TenantId | undefined | null {
  const given = values.get('--tenant')
  if (given === undefined) return undefined
  return readTenantText(given) ?? null
}

export type Instant = RuleValue<{ readonly kind: 'instant' }>
const instantRule = ruleCodec({ kind: 'instant' })
const LEAF_LIMITS = {
  maxBytes: 1024,
  maxDepth: 1,
  maxItems: 1,
  maxMembers: 1,
  maxStringLength: 1024,
  maxNumberLength: 1,
}

/** An instant given as an option: null when absent, undefined when it is not an instant. */
export function instantOption(values: Option, option: string): Instant | null | undefined {
  const given = values.get(option)
  if (given === undefined) return null
  const read = instantRule.read({ kind: 'string', value: given }, LEAF_LIMITS)
  return read.ok ? (read.value as Instant) : undefined
}

export type OwnerResolution =
  | { readonly kind: 'owner'; readonly owner: TenantId }
  | { readonly kind: 'exit'; readonly code: ExitCode }

type Asking = Readonly<{
  login: Pick<Extract<LoadedLogin, { kind: 'login' }>, 'directory' | 'tenant' | 'link'>
  newId: () => string
}>
const NOT_ITS_SESSION = new Set(['denied', 'not-found'])

/** Which of these tenants has the session, as the server tells; `untold`: it could not say of one, and no other has it. */
async function tenantThatHas(
  session: string,
  tenants: readonly TenantId[],
  { login, newId }: Asking,
): Promise<TenantId | 'none' | 'untold'> {
  let told = true
  for (const tenant of tenants) {
    const body = { tenant, session }
    const result = await login.link.call(sessionProtocol, 'read-session-place', body, newId())
    if (result.kind === 'rejected') return 'none'
    if (result.kind === 'response' && result.outcome === 'succeeded') return tenant
    if (result.kind !== 'response' || !NOT_ITS_SESSION.has(result.outcome)) told = false
  }
  return told ? 'none' : 'untold'
}

/** The tenant a session belongs to: the one given, the one recorded here, or the one the server says has it. */
export async function resolveOwner(
  command: string,
  session: string,
  given: TenantId | undefined,
  asking: Asking,
  output: CliOutput,
): Promise<OwnerResolution> {
  if (given !== undefined) return { kind: 'owner', owner: given }
  const { directory, tenant: acting } = asking.login
  const records = readSessionOwners(directory)
  if (records.kind === 'failure')
    return { kind: 'exit', code: localFailure(output, records.message) }
  const recorded = readTenantText(records.owners.get(session) ?? '')
  if (recorded !== undefined) return { kind: 'owner', owner: recorded }

  const texts = new Set([encodeTenantText(acting), ...records.owners.values()])
  const tenants = [...texts].flatMap(tenant => readTenantText(tenant) ?? [])
  const told = await tenantThatHas(session, tenants, asking)
  const how = 'Add --tenant <tenant>.\n'
  if (told === 'none') {
    const message = `omne ${command}: the owner tenant of this session is unknown\n${how}`
    return { kind: 'exit', code: usageError(output, message) }
  }
  if (told === 'untold') {
    output.stderr(
      `omne ${command}: the server cannot tell the owner tenant of this session now\n${how}`,
    )
    return { kind: 'exit', code: 4 }
  }
  return { kind: 'owner', owner: told }
}

export function withoutProof(body: unknown): unknown {
  if (typeof body !== 'object' || body === null) return body
  return Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'loginProof'))
}

export function text(body: unknown, key: string): string {
  const value =
    typeof body === 'object' && body !== null
      ? Object.entries(body).find(([name]) => name === key)?.[1]
      : undefined
  return typeof value === 'string' ? value : ''
}

export function stateDirectory(environment: CommandEnvironment, create: boolean) {
  const resolved = resolveStateDirectory({
    flag: environment.homeFlag,
    environment: environment.environmentHome,
    home: environment.homeDirectory,
  })
  if (resolved.kind === 'error') return resolved
  return create
    ? ensureStateDirectory(resolved.path)
    : { kind: 'ready' as const, path: resolved.path }
}

export type LoadedLogin =
  | {
      readonly kind: 'login'
      readonly directory: string
      readonly state: LoginState
      readonly tenant: TenantId
      readonly link: Link
    }
  | { readonly kind: 'exit'; readonly code: ExitCode }

export function loadLogin(
  values: Option,
  output: CliOutput,
  environment: CommandEnvironment,
): LoadedLogin {
  const given = givenServer(values, environment)
  if (given !== undefined && openLink(environment, given).kind === 'refused')
    return { kind: 'exit', code: refusedServer(output) }

  const directory = stateDirectory(environment, false)
  if (directory.kind === 'error')
    return { kind: 'exit', code: localFailure(output, directory.message) }
  const login = readLoginState(directory.path)
  if (login.kind === 'failure') return { kind: 'exit', code: localFailure(output, login.message) }
  const tenant = readTenantText(login.state.tenantId)
  if (tenant === undefined) return { kind: 'exit', code: localFailure(output, invalidLogin) }
  const opened = openLink(environment, given ?? login.state.server, {
    proof: login.state.loginProof,
    tenant: encodeTenantText(tenant),
  })
  if (opened.kind === 'refused') return { kind: 'exit', code: localFailure(output, invalidLogin) }
  const link =
    login.state.delegate === undefined
      ? opened.link
      : tellingWhose(opened.link, login.state.delegate, output)
  return { kind: 'login', directory: directory.path, state: login.state, tenant, link }
}

/** Why a login a person gave to another is denied: the call is the person's to make, or the login has ended. Said once, beside the answer. */
function tellingWhose(link: Link, delegate: string, output: CliOutput): Link {
  let told = false
  return {
    ...link,
    async call(protocol, operation, body, messageId) {
      const result = await link.call(protocol, operation, body, messageId)
      if (result.kind === 'response' && result.outcome === 'denied' && !told) {
        told = true
        const why =
          protocol.operations[operation]?.delegable === true
            ? `${protocol.name} ${operation} was refused, though such a login may call it. Most likely it was ended by the person or ran out. Ask the person for another: omne delegate-login.`
            : `this is not part of it: ${protocol.name} ${operation} takes the login of the person. Tell the person what to do and where.`
        output.stderr(`omne: this login was given to ${delegate} to extend this omne, and ${why}\n`)
      }
      return result
    },
  }
}
