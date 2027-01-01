import { actingFor, issuedFor } from './acting.ts'
import type {
  AccessIdentity,
  CallerToKeep,
  CallerTokens,
  CredentialedCall,
  InProcessAnswer,
  InProcessCall,
  KeptCaller,
  LoginResult,
  LoginIdentity,
  Principal,
} from '@omne-harness/access-cordis-contract'
import type { JsonLimits } from '@omne-harness/json-text'
import {
  withheld,
  type Codec,
  type CodecResult,
  type OperationContract,
} from '@omne-harness/public-contract'
import type { Entered, Refusal } from '../registry/registry.ts'
import { refusedToDelegate, type AskedOf } from './identity-rule.ts'
import { settleCall, systemClock, type SettledAnswer } from '../settle/settle.ts'
import type {
  ForwardedAnswer,
  ForwardedCall,
  ForwardedCaller,
  PipelineAccess,
  PipelineSettings,
  UnitHoldAnswer,
} from './pipeline.ts'

type Limits = Pick<PipelineSettings, 'bodyLimits' | 'readLimits' | 'writeLimits'>

type Identified =
  | Readonly<{
      kind: 'caller'
      principal: LoginIdentity | Principal | undefined
      login?: LoginIdentity
    }>
  | Readonly<{ kind: 'refused' | 'unavailable' }>

const NOT_EXECUTED = (refusal: Refusal): InProcessAnswer => ({
  kind: 'not-executed',
  reason: refusal.refused,
})

const NOT_HERE: InProcessAnswer = { kind: 'not-executed', reason: 'unavailable' }

const answered = (outcome: string, body?: unknown): InProcessAnswer => ({
  kind: 'answered',
  outcome,
  body,
})

type Called = Readonly<{
  protocol: InProcessCall['protocol']
  operation: string
  tenant: string
  id: string
}>

type Recognition<C extends Called> = Readonly<{
  recognise(port: AccessIdentity, call: C): Promise<LoginResult>
}>

type Naming<C extends Called> = (call: C) => ForwardedCaller

const resumed: Recognition<InProcessCall> = {
  recognise: (port, call) => port.resumeLogin(call.login, call.tenant),
}

const sealedBy = (tokens: CallerTokens): Recognition<CredentialedCall> => ({
  recognise: (_port, call) => tokens.identify(call.token, call.tenant),
})

const namedBy = (tokens: CallerTokens): Recognition<ForwardedCall> => ({
  recognise: (port, call) =>
    'login' in call.caller
      ? port.resumeLogin(call.caller.login, call.tenant)
      : tokens.identify(call.caller.token, call.tenant),
})

async function identified<C extends Called>(
  asked: AskedOf,
  port: AccessIdentity,
  call: C,
  recognition: Recognition<C>,
): Promise<Identified> {
  const rule = asked.identity
  if (rule === 'none') return { kind: 'caller', principal: undefined }
  try {
    const recognised = await recognition.recognise(port, call)
    if (recognised.outcome !== 'identified') return failed(recognised.outcome)
    if (refusedToDelegate(asked, recognised.delegated)) return failed('denied')
    const login = recognised.login
    if (rule === 'login') return { kind: 'caller', principal: login, login }
    const acting = await port.actFor(login, call.tenant)
    if (acting.outcome !== 'issued') return failed(acting.outcome)
    issuedFor(acting.principal, call.tenant)
    return { kind: 'caller', principal: acting.principal, login }
  } catch {
    return { kind: 'unavailable' }
  }
}

const failed = (outcome: 'denied' | 'basis-unavailable'): Identified => ({
  kind: outcome === 'denied' ? 'refused' : 'unavailable',
})

type Bodied = Readonly<{ wire: unknown; value: unknown }>

type BodyOf<C> = (
  call: C,
  contract: OperationContract,
  limits: JsonLimits,
  revision: number,
) => CodecResult<Bodied>

const unwritable = (thrown: unknown): CodecResult<never> => ({
  ok: false,
  rejection: { at: [], given: 'a value that could not be written', allows: String(thrown) },
})

const fromWire = (
  contract: OperationContract,
  wire: unknown,
  limits: JsonLimits,
  revision: number,
): CodecResult<Bodied> => {
  try {
    const read = contract.body.read(wire as never, limits, revision)
    return read.ok ? { ok: true, value: { wire, value: read.value } } : read
  } catch (thrown) {
    return unwritable(thrown)
  }
}

const fromValue: BodyOf<InProcessCall | CredentialedCall> = (call, contract, limits, revision) => {
  try {
    const wire = contract.body.write(call.body as never, limits, revision)
    return wire.ok ? fromWire(contract, wire.value, limits, revision) : wire
  } catch (thrown) {
    return unwritable(thrown)
  }
}

function valueOf(
  contract: OperationContract,
  answer: Readonly<{ outcome: string; body: unknown }>,
  limits: JsonLimits,
  revision: number,
): unknown {
  const codec = (contract.outcomes as Readonly<Record<string, true | Codec<unknown>>>)[
    answer.outcome
  ]
  if (codec === undefined || codec === true) return undefined
  const read = codec.read(answer.body as never, limits, revision)
  return read.ok ? read.value : undefined
}

function gate(
  access: PipelineAccess,
  call: Called,
  rule: OperationContract['identity'],
  value: unknown,
  login: LoginIdentity | undefined,
): Promise<UnitHoldAnswer> {
  const hold = access.unitHold
  if (hold === undefined) return Promise.resolve({ kind: 'held' })
  const acting = rule === 'acting-tenant' ? call.tenant : undefined
  const { name, major } = call.protocol
  return hold({
    path: `/api/${name}/v${String(major)}/${call.operation}`,
    headers: { 'omne-acting-tenant': call.tenant },
    body: value,
    actsFor: login && actingFor(access.identity, login, acting),
  }).catch(() => ({ kind: 'unavailable', diagnostic: 'unit_gate_fault' }))
}

type Ran =
  | Readonly<{
      kind: 'settled'
      settled: SettledAnswer
      contract: OperationContract
      revision: number
    }>
  | Readonly<{ kind: 'answer'; answer: InProcessAnswer }>
  | Readonly<{
      kind: 'elsewhere'
      owner: string
      wire: unknown
      contract: OperationContract
      revision: number
    }>

/** The registry entry of a call: the deployment's first; where nothing is mounted there, the tenant's own, once its caller may act for it. */
async function entered<C extends Called>(
  access: PipelineAccess,
  call: C,
  mayAct: (call: C) => Promise<boolean>,
): Promise<Entered | Refusal> {
  const first = access.registry.enter(call.protocol, call.operation)
  if (!('refused' in first) || first.refused !== 'not-mounted') return first
  if (access.tenantScope === undefined || !(await mayAct(call))) return first
  const own = access.registry.enter(call.protocol, call.operation, access.tenantScope(call.tenant))
  return 'refused' in own && own.refused === 'not-mounted' ? first : own
}

type Admitted = Readonly<{
  caller: Extract<Identified, { kind: 'caller' }>
  body: Bodied
}>

async function admitted<C extends Called>(
  access: PipelineAccess,
  limits: JsonLimits,
  how: Readonly<{ recognition: Recognition<C>; bodyOf: BodyOf<C> }>,
  call: C,
  at: Readonly<{ contract: OperationContract; revision: number }>,
): Promise<Admitted | InProcessAnswer> {
  const { contract, revision } = at
  const caller = await identified(contract, access.identity, call, how.recognition)
  if (caller.kind !== 'caller')
    return answered(caller.kind === 'refused' ? 'denied' : 'basis-unavailable')
  const body = how.bodyOf(call, contract, limits, revision)
  if (body.ok) return { caller, body: body.value }
  const rejection = contract.carriesCredential === true ? withheld(body.rejection) : body.rejection
  return answered('protocol-rejected', { rejection })
}

function runner<C extends Called>(
  access: PipelineAccess,
  settings: Limits,
  recognition: Recognition<C>,
  bodyOf: BodyOf<C>,
): (call: C) => Promise<Ran> {
  const clock = access.clock ?? systemClock
  const mayAct = async (call: C): Promise<boolean> =>
    (await identified({ identity: 'acting-tenant' }, access.identity, call, recognition)).kind ===
    'caller'
  return async call => {
    const entry = await entered(access, call, mayAct)
    if ('refused' in entry) return { kind: 'answer', answer: NOT_EXECUTED(entry) }
    const { member, revision } = entry
    const stop = (answer: InProcessAnswer): Ran => {
      entry.leave()
      return { kind: 'answer', answer }
    }
    if (member.kind !== 'operation') return stop({ kind: 'not-executed', reason: 'not-offered' })
    const { contract } = member
    const limits = settings.readLimits(settings.bodyLimits[contract.limit])
    const checked = await admitted(access, limits, { recognition, bodyOf }, call, {
      contract,
      revision,
    })
    if (!('caller' in checked)) return stop(checked)
    const { caller, body } = checked
    const held = await gate(access, call, contract.identity, body.value, caller.login)
    if (held.kind === 'refused') return stop(answered('denied'))
    if (held.kind === 'unavailable') return stop(NOT_HERE)
    if (held.kind === 'elsewhere') {
      entry.leave()
      return { kind: 'elsewhere', owner: held.owner, wire: body.wire, contract, revision }
    }
    const within = held.within ?? (<T>(run: () => Promise<T>) => run())
    const settled = await within(() =>
      settleCall({
        entered: entry,
        principal: caller.principal,
        messageId: call.id,
        revision,
        body: body.value,
        limits: settings.writeLimits,
        config: { graceMs: access.graceMs },
        clock,
        respond: () => undefined,
      }),
    )
    return { kind: 'settled', settled, contract, revision }
  }
}

type Valued = Readonly<{
  settled: Readonly<{ outcome: string; body: unknown }>
  contract: OperationContract
  revision: number
}>

const valued = (ran: Valued, settings: Limits): InProcessAnswer =>
  answered(
    ran.settled.outcome,
    valueOf(ran.contract, ran.settled, settings.writeLimits, ran.revision),
  )

/** Hands a call whose unit another process holds to that process, and to the next one it names, twice at most. */
async function handOver(
  access: PipelineAccess,
  settings: Limits,
  ran: Extract<Ran, { kind: 'elsewhere' }>,
  call: ForwardedCall,
): Promise<InProcessAnswer> {
  let owner = ran.owner
  for (let tries = 0; tries < 2 && access.forward !== undefined; tries += 1) {
    const told = await access.forward(owner, call).catch((): ForwardedAnswer => ({ kind: 'lost' }))
    switch (told.kind) {
      case 'settled':
        return valued({ ...ran, settled: told }, settings)
      case 'answer':
        return told.answer
      case 'lost':
        return answered(ran.contract.effect === 'commit' ? 'unknown' : 'basis-unavailable')
      case 'elsewhere':
        owner = told.owner
    }
  }
  return NOT_HERE
}

function inProcessCalls<C extends InProcessCall | CredentialedCall>(
  access: PipelineAccess,
  settings: Limits,
  recognition: Recognition<C>,
  naming: Naming<C>,
): (call: C) => Promise<InProcessAnswer> {
  const run = runner(access, settings, recognition, fromValue)
  return async call => {
    const ran = await run(call)
    if (ran.kind === 'answer') return ran.answer
    if (ran.kind === 'settled') return valued(ran, settings)
    const { protocol, operation, tenant, id } = call
    const caller = naming(call)
    return handOver(access, settings, ran, {
      protocol,
      operation,
      body: ran.wire,
      tenant,
      id,
      caller,
    })
  }
}

/** Does an operation as a call from a client would be done, without the network: enter, identify, check the body, pass the unit gate, settle, leave. */
export function createInProcessCalls(
  access: PipelineAccess,
  settings: Limits,
): (call: InProcessCall) => Promise<InProcessAnswer> {
  return inProcessCalls(access, settings, resumed, call => ({ login: call.login }))
}

/** The same, for a caller that holds a caller token: the login the host sealed into it is resumed for the tenant it was sealed for. */
export function createCredentialCalls(
  access: PipelineAccess,
  settings: Limits,
): (call: CredentialedCall) => Promise<InProcessAnswer> {
  return inProcessCalls(access, settings, sealedBy(access.callerTokens), call => ({
    token: call.token,
  }))
}

/** A call another process handed over because this one holds its unit: done here as there, or named on to its holder. */
export function createForwardedCalls(
  access: PipelineAccess,
  settings: Limits,
): (call: ForwardedCall) => Promise<ForwardedAnswer> {
  const run = runner(
    access,
    settings,
    namedBy(access.callerTokens),
    (call, contract, limits, revision) => fromWire(contract, call.body, limits, revision),
  )
  return async call => {
    const ran = await run(call)
    if (ran.kind === 'answer') return ran
    if (ran.kind === 'elsewhere') return { kind: 'elsewhere', owner: ran.owner }
    return { kind: 'settled', outcome: ran.settled.outcome, body: ran.settled.body }
  }
}

/** Seals the caller a port was opened for into a caller token; an identity that cannot answer now is unavailable. */
export function createCallerKeeping(
  access: PipelineAccess,
): (caller: CallerToKeep) => Promise<KeptCaller> {
  return async ({ principal, tenant }) => {
    try {
      return await access.callerTokens.keep(principal, tenant)
    } catch {
      return { outcome: 'basis-unavailable' }
    }
  }
}
