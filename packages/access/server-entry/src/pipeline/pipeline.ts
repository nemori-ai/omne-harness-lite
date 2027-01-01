import type { ServerIdentity } from '../availability/availability.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isDeepStrictEqual } from 'node:util'
import type {
  AccessIdentity,
  CallerTokens,
  InProcessAnswer,
  LoginIdentity,
  LoginResult,
} from '@omne-harness/access-cordis-contract'
import type { Scope } from '@omne-harness/dynamis'
import { readJsonBytes, type JsonLimits } from '@omne-harness/json-text'
import {
  livesAt,
  withheld,
  type Codec,
  type OperationContract,
  type Rejection,
} from '@omne-harness/public-contract'
import {
  createObservationHub,
  type HubDiagnosticCode,
  type HubOpen,
  type HubSettings,
  type ObservationHub,
} from '../observation-hub/hub.ts'
import type { LoginCheck } from '../observation-hub/records.ts'
import type { Entered, Refusal, RegistryForPipeline } from '../registry/registry.ts'
import {
  settleCall,
  systemClock,
  type Clock,
  type Confirmation,
  type SettleInput,
  type SettleNote,
} from '../settle/settle.ts'
import { parseAddress, pathOf, type Address } from './address.ts'
import {
  EMPTY_BODY,
  rejectedBody,
  writeAnswer,
  OPEN_GATE,
  type OutboundGate,
  writeBare,
  writeNotExecuted,
  type NotExecuted,
} from './answer.ts'
import { readBody } from './body.ts'
import { contentTypeAccepted, countHeader, hostAccepted } from './headers.ts'
import { actingFor } from './acting.ts'
import { establish, proofOf, tenantOf, type Established, type SignedIn } from './identity-rule.ts'
import { watchCall, type CallWatch, type Interruption } from './watch.ts'

export type PipelineAccess = Readonly<{
  registry: RegistryForPipeline
  identity: AccessIdentity
  callerTokens: CallerTokens
  graceMs: number
  tenantScope?: (tenant: string) => Scope
  frameQueueBytes: number
  availabilityBacklog: number
  server?: ServerIdentity
  clock?: Clock
  diagnostics?: (event: PipelineDiagnostic) => void
  beforeOutbound?: OutboundGate
  unitHold?: (input: UnitHoldInput) => Promise<UnitHoldAnswer>
  onUnitUnwatched?: (unit: string) => void
  forward?: (owner: string, call: ForwardedCall) => Promise<ForwardedAnswer>
}>

export type ForwardedCaller = Readonly<{ login: string }> | Readonly<{ token: string }>

export type ForwardedCall = Readonly<{
  protocol: Readonly<{ name: string; major: number }>
  operation: string
  body: unknown
  tenant: string
  id: string
  caller: ForwardedCaller
}>

export type ForwardedAnswer =
  | Readonly<{ kind: 'settled'; outcome: string; body: unknown }>
  | Readonly<{ kind: 'answer'; answer: InProcessAnswer }>
  | Readonly<{ kind: 'elsewhere'; owner: string }>
  | Readonly<{ kind: 'lost' }>

export type UnitHoldInput = Readonly<{
  path: string
  headers: Readonly<Record<string, string | string[] | undefined>>
  body: unknown
  /** Given when the call has a login: whether it may act for a tenant the call names, before any unit is taken. */
  actsFor?: ((tenant: string) => Promise<ActsFor>) | undefined
}>

export type ActsFor = 'yes' | 'no' | 'unknown'

const issuedTenant = (rule: string, req: IncomingMessage): string | undefined =>
  rule === 'acting-tenant' ? tenantOf(req) : undefined

export type UnitSurrounding = <T>(run: () => Promise<T>) => Promise<T>

type HeldSurrounding = Readonly<{ within: UnitSurrounding; unit?: string }>

const PLAIN: HeldSurrounding = { within: run => run() }

type Gated = Readonly<{
  body: unknown
  login: SignedIn | undefined
  messageId: string
  member: Readonly<{ contract: Readonly<{ identity: string }> }>
}>

async function unitSurrounding(
  access: PipelineAccess,
  req: IncomingMessage,
  res: ServerResponse,
  gated: Gated,
): Promise<HeldSurrounding | undefined> {
  const { body, login, messageId, member } = gated
  const acting = issuedTenant(member.contract.identity, req)
  const actsFor = login && actingFor(access.identity, login.identity, acting)
  const hold = await access.unitHold?.({
    path: req.url ?? '/',
    headers: req.headers,
    body,
    actsFor,
  })
  if (hold === undefined) return PLAIN
  return surroundingOf(hold, res, messageId, access.beforeOutbound ?? OPEN_GATE)
}

async function surroundingOf(
  hold: UnitHoldAnswer,
  res: ServerResponse,
  messageId: string,
  pass: OutboundGate,
): Promise<HeldSurrounding | undefined> {
  switch (hold.kind) {
    case 'held':
      return {
        within: hold.within ?? PLAIN.within,
        ...(hold.unit === undefined ? {} : { unit: hold.unit }),
      }
    case 'refused':
      await writeAnswer(res, { outcome: 'denied', body: EMPTY_BODY, messageId, close: false }, pass)
      return undefined
    case 'elsewhere':
      writeBare(res, 409, { 'x-omne-unit-owner': hold.owner })
      return undefined
    case 'unavailable':
      writeBare(res, 503, { 'x-omne-unit': hold.diagnostic })
      return undefined
  }
}

export type UnitHoldAnswer =
  | Readonly<{ kind: 'held'; within?: UnitSurrounding; unit?: string }>
  | Readonly<{ kind: 'refused' }>
  | Readonly<{ kind: 'elsewhere'; owner: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type RequestSlots = Readonly<{
  take: (res: ServerResponse) => (() => void) | undefined
}>

export type PipelineDiagnosticCode =
  | 'access.path-rejected'
  | 'access.method-rejected'
  | 'access.host-rejected'
  | 'access.content-type-rejected'
  | 'access.not-mounted'
  | 'access.not-offered'
  | 'access.protocol-conflict'
  | 'access.registry-unavailable'
  | 'access.busy'
  | 'access.message-id-rejected'
  | 'access.revision-rejected'
  | 'access.identity-denied'
  | 'access.identity-unavailable'
  | 'access.identity-fault'
  | 'access.login-revoked-before-answer'
  | 'access.body-over-limit'
  | 'access.body-rejected'
  | 'access.aborted'
  | 'access.caller-gone'
  | 'access.listener-fault'
  | 'access.report-fault'
  | SettleNote
  | HubDiagnosticCode

export type PipelineDiagnostic = Readonly<{
  code: PipelineDiagnosticCode
  path?: string
  protocol?: string
  major?: number
  operation?: string
  /** On a conflict: the instances that hold the protocol at once. */
  by?: readonly string[]
}>

export type PipelineSettings = Readonly<{
  loopback: string
  bodyLimits: Readonly<Record<OperationContract['limit'], number>>
  readLimits: (maxBytes: number) => JsonLimits
  writeLimits: JsonLimits
  slots: RequestSlots
  observations: Readonly<{ perLogin: number; perInstance: number }>
  heartbeatMs: number
}>

export type Admission =
  | Readonly<{
      kind: 'refused'
      status: 404 | 405 | 415 | 421
      code: PipelineDiagnosticCode
      path: string
      address?: Address
      notExecuted?: NotExecuted
      by?: readonly string[]
    }>
  | Readonly<{ kind: 'entered'; address: Address; entered: Entered }>

export function admit(
  req: IncomingMessage,
  registry: RegistryForPipeline,
  loopback: string,
): Admission {
  const target = req.url ?? ''
  const address = parseAddress(target)
  if (address === undefined)
    return { kind: 'refused', status: 404, code: 'access.path-rejected', path: pathOf(target) }
  const refused = (status: 404 | 405 | 415 | 421, code: PipelineDiagnosticCode): Admission => ({
    kind: 'refused',
    status,
    code,
    path: address.path,
    address,
  })
  if (req.method !== 'POST') return refused(405, 'access.method-rejected')
  if (!hostAccepted(req, loopback)) return refused(421, 'access.host-rejected')
  if (!contentTypeAccepted(req)) return refused(415, 'access.content-type-rejected')
  const key = { name: address.protocol, major: address.major }
  const entered = registry.enter(key, address.name)
  if (!('refused' in entered)) return { kind: 'entered', address, entered }
  return refusedBy(address, entered)
}

function refusedBy(address: Address, entered: Refusal): Admission {
  return {
    kind: 'refused',
    status: 404,
    code: NOT_EXECUTED_CODE[entered.refused],
    path: address.path,
    address,
    notExecuted: entered.refused,
    ...(entered.by !== undefined && { by: entered.by }),
  }
}

async function ownsThere(
  identity: PipelineAccess['identity'],
  proof: string,
  tenant: string,
): Promise<boolean> {
  try {
    const login = await identity.identifyLogin(proof)
    if (login.outcome !== 'identified' || login.delegated === true) return false
    return (await identity.actFor(login.login, tenant)).outcome === 'issued'
  } catch {
    return false
  }
}

/** A protocol the deployment does not have may be the caller's tenant's own: asked again in that scope only once the login may act for it. */
async function ownAdmission(
  req: IncomingMessage,
  first: Admission,
  access: PipelineAccess,
): Promise<Admission | undefined> {
  const { tenantScope } = access
  if (first.kind !== 'refused' || first.notExecuted !== 'not-mounted') return undefined
  const proof = proofOf(req)
  const tenant = tenantOf(req)
  if (tenantScope === undefined || first.address === undefined) return undefined
  if (proof === undefined || tenant === undefined) return undefined
  if (!(await ownsThere(access.identity, proof, tenant))) return undefined
  const { address } = first
  const key = { name: address.protocol, major: address.major }
  const entered = access.registry.enter(key, address.name, tenantScope(tenant))
  if (!('refused' in entered)) return { kind: 'entered', address, entered }
  return entered.refused === 'not-mounted' ? undefined : refusedBy(address, entered)
}

async function admitFor(
  req: IncomingMessage,
  access: PipelineAccess,
  loopback: string,
): Promise<Admission> {
  const first = admit(req, access.registry, loopback)
  return (await ownAdmission(req, first, access)) ?? first
}

const NOT_EXECUTED_CODE = {
  'not-mounted': 'access.not-mounted',
  'not-offered': 'access.not-offered',
  conflict: 'access.protocol-conflict',
  unavailable: 'access.registry-unavailable',
} as const satisfies Readonly<Record<NotExecuted, PipelineDiagnosticCode>>

function eventOf(
  code: PipelineDiagnosticCode,
  path: string,
  address?: Address,
  by?: readonly string[],
): PipelineDiagnostic {
  if (address === undefined) return { code, path }
  const { protocol, major, name: operation } = address
  return { code, path, protocol, major, operation, ...(by !== undefined && { by }) }
}

const MESSAGE_ID = /^[\x21-\x7e]{1,128}$/

function messageIdOf(req: IncomingMessage): string | undefined {
  if (countHeader(req, 'omne-message-id') !== 1) return undefined
  const value = req.headers['omne-message-id']
  return typeof value === 'string' && MESSAGE_ID.test(value) ? value : undefined
}

const REVISION = /^[1-9][0-9]{0,8}$/

/** The revision the caller says it is at. No header is revision 1; a header that cannot be read is none. */
function claimedRevision(req: IncomingMessage): number | undefined {
  const count = countHeader(req, 'omne-contract-revision')
  if (count === 0) return 1
  const value = req.headers['omne-contract-revision']
  return count === 1 && typeof value === 'string' && REVISION.test(value)
    ? Number(value)
    : undefined
}

type Opening =
  | Readonly<{ kind: 'opened'; messageId: string; revision: number }>
  | Readonly<{
      kind: 'refused'
      code: 'access.message-id-rejected' | 'access.revision-rejected'
      carried: Readonly<{ messageId?: string }>
      rejection: Rejection
    }>

/** The message id, then the revision the call is read and written at: the lesser of the two ends'. */
const HEADER_SHOWN = 120

const headerText = (value: string | readonly string[] | undefined): string => {
  if (value === undefined) return 'missing'
  if (typeof value !== 'string') return `given ${String(value.length)} times`
  const shown = JSON.stringify(value)
  return shown.length <= HEADER_SHOWN
    ? shown
    : `${shown.slice(0, HEADER_SHOWN)}… (${String(value.length)} characters)`
}

function openingOf(req: IncomingMessage, entered: Entered): Opening {
  const messageId = messageIdOf(req)
  if (messageId === undefined)
    return {
      kind: 'refused',
      code: 'access.message-id-rejected',
      carried: {},
      rejection: {
        at: [],
        given: `the header omne-message-id ${headerText(req.headers['omne-message-id'])}`,
        allows: 'one omne-message-id header: 1 to 128 visible ASCII characters, no space',
      },
    }
  const claimed = claimedRevision(req)
  if (claimed === undefined || !livesAt(entered.member.contract.since, claimed))
    return {
      kind: 'refused',
      code: 'access.revision-rejected',
      carried: { messageId },
      rejection:
        claimed === undefined
          ? {
              at: [],
              given: `the header omne-contract-revision ${headerText(req.headers['omne-contract-revision'])}`,
              allows:
                'one omne-contract-revision header: a whole number from 1, without a leading zero',
            }
          : {
              at: [],
              given: `contract revision ${String(claimed)}`,
              allows: `a contract revision this ${entered.member.kind} lives at: ${String(entered.member.contract.since ?? 1)} or later`,
            },
    }
  return { kind: 'opened', messageId, revision: Math.min(entered.revision, claimed) }
}

function refuse(res: ServerResponse, refusal: Extract<Admission, { kind: 'refused' }>): void {
  if (refusal.notExecuted !== undefined) return writeNotExecuted(res, refusal.notExecuted)
  writeBare(res, refusal.status, refusal.status === 405 ? { allow: 'POST' } : {})
}

const quietly =
  (sink: PipelineAccess['diagnostics']) =>
  (event: PipelineDiagnostic): void => {
    try {
      sink?.(event)
    } catch {}
  }

const refused = (rejection: Rejection, close: boolean) =>
  ({ outcome: 'protocol-rejected', body: rejectedBody(rejection), close }) as const

const overLimit = (maxBytes: number): Rejection => ({
  at: [],
  given: 'a body past the limit',
  allows: `a body of at most ${String(maxBytes)} bytes`,
})

type BodyOutcome =
  | Readonly<{ kind: 'read'; value: unknown }>
  | Readonly<{ kind: 'over'; maxBytes: number }>
  | Readonly<{ kind: 'rejected'; rejection: Rejection }>
  | Readonly<{ kind: 'interrupted'; by: Interruption }>

type BodyRule = Readonly<{
  limit: OperationContract['limit']
  codec: Codec<unknown>
  credential: boolean
}>

function bodyRuleOf(member: Entered['member']): BodyRule {
  return member.kind === 'operation'
    ? {
        limit: member.contract.limit,
        codec: member.contract.body,
        credential: member.contract.carriesCredential === true,
      }
    : { limit: member.contract.limit ?? 'small', codec: member.contract.open, credential: false }
}

async function readBodyOf(
  req: IncomingMessage,
  rule: BodyRule,
  settings: PipelineSettings,
  watch: CallWatch,
  revision: number,
): Promise<BodyOutcome> {
  const maxBytes = settings.bodyLimits[rule.limit]
  const read = await readBody(req, maxBytes, watch.halt)
  if (read.kind === 'over') return { kind: 'over', maxBytes }
  if (read.kind === 'aborted') return { kind: 'interrupted', by: 'gone' }
  if (read.kind === 'stopped') return { kind: 'interrupted', by: watch.interruption() ?? 'gone' }
  const limits = settings.readLimits(maxBytes)
  const json = readJsonBytes(read.bytes, limits)
  if (json.kind !== 'ok')
    return {
      kind: 'rejected',
      rejection: {
        at: [],
        given: `a body that does not read as JSON (${json.kind})`,
        allows: 'one JSON text within the limits of this operation',
      },
    }
  const decoded = rule.codec.read(json.value, limits, revision)
  if (decoded.ok) return { kind: 'read', value: decoded.value }
  return {
    kind: 'rejected',
    rejection: rule.credential ? withheld(decoded.rejection) : decoded.rejection,
  }
}

async function checkLogin(identity: AccessIdentity, login: SignedIn): Promise<LoginCheck> {
  const result = await identity.identifyLogin(login.proof)
  if (result.outcome === 'identified') return 'valid'
  return result.outcome === 'denied' ? 'denied' : 'unavailable'
}

async function confirmLogin(
  identity: AccessIdentity,
  login: SignedIn,
  note: (code: PipelineDiagnosticCode) => void,
): Promise<Confirmation> {
  let result: LoginResult
  try {
    result = await identity.identifyLogin(login.proof)
  } catch {
    note('access.identity-fault')
    return 'unavailable'
  }
  if (result.outcome === 'basis-unavailable') {
    note('access.identity-unavailable')
    return 'unavailable'
  }
  if (result.outcome === 'identified' && isDeepStrictEqual(result.login, login.identity))
    return 'valid'
  note('access.login-revoked-before-answer')
  return 'denied'
}

function loginHooks(
  identity: AccessIdentity,
  login: SignedIn | undefined,
  contract: OperationContract,
  note: (code: PipelineDiagnosticCode) => void,
): Pick<SettleInput, 'reportAccess' | 'confirm'> {
  if (login === undefined) return {}
  const reportAccess = (): void => report(identity, login.identity, note)
  if (contract.effect !== 'read') return { reportAccess }
  return { reportAccess, confirm: () => confirmLogin(identity, login, note) }
}

function report(
  identity: AccessIdentity,
  login: LoginIdentity,
  note: (code: PipelineDiagnosticCode) => void,
): void {
  let pending: Promise<void>
  try {
    pending = identity.reportAccess(login)
  } catch {
    note('access.report-fault')
    return
  }
  Promise.resolve(pending).catch(() => note('access.report-fault'))
}

function loginOf(
  identity: AccessIdentity,
  login: SignedIn | undefined,
  countsAsAccess: boolean,
  note: (code: PipelineDiagnosticCode) => void,
): Pick<HubOpen, 'loginKey' | 'checkLogin' | 'reportAccess'> {
  if (login === undefined) return {}
  return {
    loginKey: login.proof,
    checkLogin: () => checkLogin(identity, login),
    ...(countsAsAccess ? { reportAccess: () => report(identity, login.identity, note) } : {}),
  }
}

function haltedWith(entered: Entered, halt: AbortSignal): Entered {
  const ended = new AbortController()
  const abort = (): void => ended.abort()
  const sources = [entered.signal, halt]
  for (const source of sources) source.addEventListener('abort', abort)
  if (sources.some(source => source.aborted)) abort()
  return {
    ...entered,
    signal: ended.signal,
    leave: () => {
      for (const source of sources) source.removeEventListener('abort', abort)
      entered.leave()
    },
  }
}

export type Pipeline = Readonly<{
  handle: (req: IncomingMessage, res: ServerResponse, halt: AbortSignal) => Promise<void>
  unitWatched: (unit: string) => boolean
  endUnitObservations: (unit: string) => void
  endObservations: () => Promise<void>
}>

const hubSettingsOf = (
  access: PipelineAccess,
  settings: PipelineSettings,
  clock: Clock,
  beforeOutbound: OutboundGate,
): HubSettings => ({
  limits: settings.observations,
  heartbeatMs: settings.heartbeatMs,
  loginCheckIntervalMs: settings.heartbeatMs,
  frameQueueBytes: access.frameQueueBytes,
  graceMs: access.graceMs,
  clock,
  writeLimits: settings.writeLimits,
  beforeOutbound,
  onUnwatched: access.onUnitUnwatched,
})

function observationKeys(): (address: Address, messageId: string, login?: SignedIn) => string {
  let unrecognised = 0
  return (address, messageId, login) =>
    login === undefined
      ? `unrecognised:${(unrecognised += 1)}`
      : [login.proof, address.path, messageId].join('\n')
}

type DispatchContext = Readonly<{
  access: PipelineAccess
  settings: PipelineSettings
  clock: Clock
  pass: OutboundGate
  hub: ObservationHub
  observationKey: (address: Address, messageId: string, login?: SignedIn) => string
}>

type DispatchCall = Readonly<{
  address: Address
  entered: Entered
  caller: Extract<Established, { kind: 'caller' }>
  body: unknown
  messageId: string
  revision: number
  held: HeldSurrounding
  note: (code: PipelineDiagnosticCode) => void
  res: ServerResponse
  giveBack: () => void
}>

async function dispatchHeld(ctx: DispatchContext, call: DispatchCall): Promise<void> {
  const { access, settings, clock, pass, hub, observationKey } = ctx
  const { address, entered, caller, body, messageId, revision, held, note, res, giveBack } = call
  const { member } = entered
  const { login } = caller
  if (member.kind === 'observation')
    return held.within(() =>
      hub.open({
        entered,
        contract: member.contract,
        source: member.source,
        principal: caller.principal,
        messageId,
        revision,
        open: body,
        key: observationKey(address, messageId, login),
        ...(held.unit === undefined ? {} : { unit: held.unit }),
        ...loginOf(access.identity, login, member.contract.countsAsAccess === true, note),
        note,
        res,
        established: giveBack,
      }),
    )
  await held.within(() =>
    settleCall({
      entered,
      principal: caller.principal,
      messageId,
      revision,
      body,
      limits: settings.writeLimits,
      config: { graceMs: access.graceMs },
      clock,
      respond: answer => writeAnswer(res, { ...answer, messageId, close: false }, pass),
      ...loginHooks(access.identity, login, member.contract, note),
      note,
    }),
  )
}

export function createPipeline(access: PipelineAccess, settings: PipelineSettings): Pipeline {
  const clock = access.clock ?? systemClock
  const pass = access.beforeOutbound ?? OPEN_GATE
  const observationKey = observationKeys()
  const hub: ObservationHub = createObservationHub(hubSettingsOf(access, settings, clock, pass))
  const diagnose = quietly(access.diagnostics)

  async function serve(
    req: IncomingMessage,
    res: ServerResponse,
    admitted: Extract<Admission, { kind: 'entered' }>,
    giveBack: () => void,
  ): Promise<void> {
    const { address, entered } = admitted
    const { member } = entered
    const note = (code: PipelineDiagnosticCode): void =>
      diagnose(eventOf(code, address.path, address))
    const opening = openingOf(req, entered)
    if (opening.kind === 'refused') {
      note(opening.code)
      void writeAnswer(res, { ...refused(opening.rejection, true), ...opening.carried }, pass)
      entered.leave()
      return
    }
    const { messageId, revision } = opening
    // Before the body is read in full, an answer closes the connection: otherwise Node would read
    // the rest of the body off the wire to reuse it.
    const early = (
      outcome: 'denied' | 'basis-unavailable' | 'protocol-rejected',
      body = EMPTY_BODY,
    ): void => {
      void writeAnswer(res, { outcome, body, messageId, close: true }, pass)
      entered.leave()
    }
    const interrupted = (by: Interruption): void => {
      if (by === 'aborted') {
        note('access.aborted')
        early('basis-unavailable')
        return
      }
      note('access.caller-gone')
      entered.leave()
    }

    const unestablished = (failure: Exclude<Established, { kind: 'caller' }>): void => {
      switch (failure.kind) {
        case 'interrupted':
          return interrupted(failure.by)
        case 'refused':
          note('access.identity-denied')
          return early('denied')
        case 'unavailable':
          note(failure.thrown ? 'access.identity-fault' : 'access.identity-unavailable')
          return early('basis-unavailable')
      }
    }
    const unread = (failure: Exclude<BodyOutcome, { kind: 'read' }>): void => {
      switch (failure.kind) {
        case 'interrupted':
          return interrupted(failure.by)
        case 'over':
          note('access.body-over-limit')
          return early('protocol-rejected', rejectedBody(overLimit(failure.maxBytes)))
        case 'rejected':
          note('access.body-rejected')
          void writeAnswer(res, { ...refused(failure.rejection, false), messageId }, pass)
          entered.leave()
      }
    }
    const watch = watchCall(entered.signal, res)
    let caller: Extract<Established, { kind: 'caller' }>
    let body: unknown
    try {
      const established = await establish(member.contract, req, access.identity, watch)
      if (established.kind !== 'caller') return unestablished(established)
      caller = established
      const read = await readBodyOf(req, bodyRuleOf(member), settings, watch, revision)
      if (read.kind !== 'read') return unread(read)
      body = read.value
    } finally {
      watch.release()
    }
    const held = await unitSurrounding(access, req, res, {
      body,
      login: caller.login,
      messageId,
      member,
    })
    if (held === undefined) return entered.leave()
    await dispatchHeld(
      { access, settings, clock, pass, hub, observationKey },
      { address, entered, caller, body, messageId, revision, held, note, res, giveBack },
    )
  }

  async function handle(
    req: IncomingMessage,
    res: ServerResponse,
    halt: AbortSignal,
  ): Promise<void> {
    const admitted = await admitFor(req, access, settings.loopback)
    if (admitted.kind === 'refused') {
      diagnose(eventOf(admitted.code, admitted.path, admitted.address, admitted.by))
      return refuse(res, admitted)
    }
    const admission = { ...admitted, entered: haltedWith(admitted.entered, halt) }
    const release = settings.slots.take(res)
    if (release === undefined) {
      diagnose(eventOf('access.busy', admission.address.path, admission.address))
      writeBare(res, 429, { 'x-omne-limit': 'in-flight-requests', 'retry-after': '1' })
      admission.entered.leave()
      return
    }
    try {
      await serve(req, res, admission, release)
    } catch (fault) {
      admission.entered.leave()
      throw fault
    } finally {
      release()
    }
  }

  return {
    unitWatched: hub.watched,
    endUnitObservations: unit => hub.endUnit(unit),
    endObservations: () => hub.endAll(),
    async handle(req, res, halt) {
      try {
        await handle(req, res, halt)
      } catch (fault) {
        const target = req.url ?? ''
        const address = parseAddress(target)
        diagnose(eventOf('access.request-fault', address?.path ?? pathOf(target), address))
        throw fault
      }
    },
  }
}
