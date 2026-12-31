import {
  decideAccept,
  dispatchLoopKey,
  dispatchRequestSchema,
  inputMisfit,
  reportShapeDefect,
  type AcceptDecision,
  type AcceptFacts,
  type AskedIsolation,
  type CallContext,
  type Dispatch,
  type DispatchRequest,
  type Dispatching,
  type GateRef,
  type ModelSelection,
  type NamedLoop,
  type PermittedCall,
} from '@omne-harness/dispatch-contract'
import { INVALID, UNAVAILABLE, UNKNOWN, done, notWritten, type Environment } from './answers.ts'
import { dispatchIdOf } from './identity.ts'
import type { ContextMoment, PortRead, WorkflowHeld } from './ports.ts'
import { copiesPossible, isolationJudged, type IsolationJudged } from './isolating.ts'
import type { PlaceAnswer } from './session-port.ts'

const NO_COPY: PortRead<ContextMoment> = { kind: 'read', value: { kind: 'none' } }
const CONFLICT = { kind: 'refused', reason: 'conflict' } as const
const GONE = { kind: 'refused', reason: 'dispatcher-archived' } as const

/** The loop a request names, as judged: none named, the loop to register, or what is missing. */
type LoopJudged =
  | Readonly<{ fact: 'none' }>
  | Readonly<{ fact: 'fits'; loop: NamedLoop }>
  | Readonly<{ fact: 'unfit'; detail: string }>
const NO_LOOP: LoopJudged = { fact: 'none' }
const NO_GRAPH: AcceptFacts['graph'] = { kind: 'none' }

type ModelJudged =
  | Readonly<{ fact: 'none'; selection: ModelSelection | null }>
  | Readonly<{ fact: 'fits'; selection: ModelSelection }>
  | Readonly<{ fact: 'unfit'; detail: string }>
const NO_MODEL: ModelJudged = { fact: 'none', selection: null }

type AllowJudged =
  | Readonly<{ fact: 'none' | 'fits'; gates: readonly GateRef[] }>
  | Readonly<{ fact: 'unfit'; detail: string }>

type Defined =
  | Readonly<{ kind: 'none' | 'absent' }>
  | Readonly<{ kind: 'found'; name: string; held: WorkflowHeld }>
  | Readonly<{ kind: 'misset'; problems: readonly string[] }>
const NOT_DEFINED = { kind: 'none' } as const

type Judged = Readonly<{
  facts: AcceptFacts
  agent: string
  context: string | null
  loop: LoopJudged
  model: ModelJudged
  allow: AllowJudged
  place: PlaceAnswer
  isolation: IsolationJudged
  defined: Defined
}>

/** What a request asks for besides its definition: a workflow hands in a graph, and names no loop, expectation or shape. */
function askedOf(request: DispatchRequest) {
  if (request.mode !== 'workflow') {
    const name = request.loop ?? null
    const key = dispatchLoopKey(name === null ? null : { name })
    const { expectation = null, shape = null } = request
    return { loop: null, key, name, expectation, shape }
  }
  const rest = { name: null, expectation: null, shape: null }
  if ('definition' in request) {
    const key = dispatchLoopKey({ definition: { name: request.definition } })
    return { loop: null, key, ...rest }
  }
  const loop = { graph: request.graph }
  return { loop, key: dispatchLoopKey(loop), ...rest }
}

function askedIsolation(request: DispatchRequest): AskedIsolation {
  if (request.mode === 'workflow' || request.isolated === false) return 'shared'
  return request.isolated === true ? 'own' : 'unsaid'
}

async function meantIsolation(
  env: Environment,
  ctx: CallContext,
  request: DispatchRequest,
  { name, place }: Dispatch,
): Promise<AskedIsolation> {
  const asked = askedIsolation(request)
  if (asked !== 'unsaid' || name === null || place === null) return asked
  const possible = await copiesPossible(env.isolation?.() ?? null, ctx, place)
  return possible === false ? 'shared' : asked
}

const definitionOf = (request: DispatchRequest): string | null =>
  'definition' in request ? request.definition : null

async function definedOf(
  env: Environment,
  ctx: CallContext,
  request: DispatchRequest,
): Promise<Defined | null> {
  const name = definitionOf(request)
  if (name === null) return NOT_DEFINED
  const models = 'models' in request ? (request.models ?? {}) : {}
  const read = await env.definitions.workflowOf(ctx.tenant, name, models)
  if (read.kind !== 'read') return null
  const { value } = read
  if (value === null) return { kind: 'absent' }
  return 'problems' in value ? { kind: 'misset', ...value } : { kind: 'found', name, held: value }
}

function graphOf(request: DispatchRequest, defined: Defined) {
  if ('graph' in request) return request.graph
  return defined.kind === 'found' ? defined.held.graph : undefined
}

function definitionFact(request: DispatchRequest, defined: Defined): AcceptFacts['definition'] {
  if (defined.kind === 'misset') return NOT_DEFINED
  if (defined.kind !== 'found') return defined
  const { input } = defined.held
  return { kind: 'found', misfit: input === null ? null : inputMisfit(input, request.instruction) }
}

/** A loop is judged against a definition the tenant sees (`seen`); without one the refusal is of the definition. Null: not readable now. */
async function loopJudged(
  env: Environment,
  ctx: CallContext,
  request: DispatchRequest,
  agent: string,
  seen: boolean,
): Promise<LoopJudged | null> {
  const { name } = askedOf(request)
  if (name === null || !seen) return NO_LOOP
  const asked = { loop: name, agent }
  const fit = await env.definitions.loopFit(ctx.tenant, asked, ctx.session)
  if (fit.kind !== 'read') return null
  return fit.value.kind === 'fits'
    ? { fact: 'fits', loop: { name, basis: fit.value.basis } }
    : { fact: 'unfit', detail: fit.value.detail }
}

async function modelJudged(
  env: Environment,
  ctx: CallContext,
  request: DispatchRequest,
  agent: string,
  seen: boolean,
): Promise<ModelJudged | null> {
  if (request.mode === 'workflow' || !seen) return NO_MODEL
  const { model = null, effort = null } = request
  if (request.mode === 'spawn' && model === null) return forkKeeping(env, ctx, effort, agent)
  if (model === null && effort === null) return NO_MODEL
  return fittedModel(env, ctx, { route: model, effort, agent, forked: request.mode === 'spawn' })
}

async function forkKeeping(
  env: Environment,
  ctx: CallContext,
  effort: Parameters<Environment['models']['check']>[1]['effort'],
  agent: string,
): Promise<ModelJudged | null> {
  const read = await env.sessions.modelOf(ctx.tenant, ctx.session)
  if (read.kind !== 'read') return null
  if (effort === null) return { fact: 'none', selection: read.value }
  return fittedModel(env, ctx, { route: read.value?.name ?? null, effort, agent, forked: true })
}

async function fittedModel(
  env: Environment,
  ctx: CallContext,
  asked: Parameters<Environment['models']['check']>[1],
): Promise<ModelJudged | null> {
  const fit = await env.models.check(ctx, asked)
  if (fit.kind !== 'read') return null
  if (fit.value.kind === 'unfit') return { fact: 'unfit', detail: fit.value.detail }
  const { name, basis } = fit.value
  const chosen = asked.effort === null ? {} : { reasoningEffort: asked.effort }
  return { fact: 'fits', selection: { name, ...chosen, basis } }
}

const LACKS = {
  reviews: 'it is looked at each time you do it yourself, and only for that time',
  asks: 'a person is asked each time you do it yourself',
  denied: 'you may not do it yourself',
} as const
const SAID_ROOM = 200
const said = ({ tool, command, params }: PermittedCall): string =>
  `${tool} ${command} ${JSON.stringify(params).slice(0, SAID_ROOM)}`

const eachOnce = (gates: readonly GateRef[]): readonly GateRef[] => [
  ...new Map(
    gates.map(gate => [JSON.stringify([gate.capability, gate.key, gate.target]), gate] as const),
  ).values(),
]

async function allowJudged(
  env: Environment,
  ctx: CallContext,
  request: DispatchRequest,
): Promise<AllowJudged | null> {
  const calls = request.mode === 'workflow' ? [] : (request.allow ?? [])
  if (calls.length === 0) return { fact: 'none', gates: [] }
  const gates: GateRef[] = []
  const lacking: string[] = []
  for (const call of calls) {
    const read = await env.permissions.standing(ctx, call)
    if (read.kind !== 'read') return null
    const { gate, stands } = read.value
    if (stands !== 'allowed') lacking.push(`${said(call)}: ${LACKS[stands]}`)
    else if (gate !== null) gates.push(gate)
  }
  return lacking.length > 0
    ? { fact: 'unfit', detail: lacking.join('; ') }
    : { fact: 'fits', gates: eachOnce(gates) }
}

async function graphJudged(
  env: Environment,
  ctx: CallContext,
  graph: ReturnType<typeof graphOf>,
  agent: string,
  seen: boolean,
): Promise<AcceptFacts['graph'] | null> {
  if (graph === undefined || !seen) return NO_GRAPH
  const asked = { graph, agent }
  const fit = await env.definitions.graphFit(ctx.tenant, asked, ctx.session)
  return fit.kind === 'read' ? fit.value : null
}

async function dispatcherOf(env: Environment, ctx: CallContext, request: DispatchRequest) {
  const { tenant, session } = ctx
  const row = await env.sessions.row(tenant, session)
  if (row.kind !== 'read') return null
  const dispatcher = row.value
  if (dispatcher === null) return GONE
  const open = await env.store.openOf(tenant, session)
  if (open.kind !== 'read') return null
  const agent = request.mode === 'workflow' ? dispatcher.agent : (request.agent ?? dispatcher.agent)
  const type = await env.definitions.typeOf(tenant, agent, session)
  if (type.kind !== 'read') return null
  return { dispatcher, open: open.value, agent, agentType: type.value }
}

const SHARED: IsolationJudged = { fact: 'none' }

async function isolationOf(
  env: Environment,
  ctx: CallContext,
  request: DispatchRequest,
  place: PlaceAnswer,
): Promise<IsolationJudged | null> {
  if (askedIsolation(request) !== 'own' || place.kind !== 'usable') return SHARED
  return isolationJudged(env.isolation?.() ?? null, ctx, place.place)
}

async function factsOf(
  env: Environment,
  ctx: CallContext,
  request: DispatchRequest,
): Promise<Judged | typeof GONE | null> {
  const found = await dispatcherOf(env, ctx, request)
  if (found === null || !('agent' in found)) return found
  const { dispatcher, open, agent, agentType } = found
  const { tenant, session } = ctx
  const seen = agentType !== null
  const defined = await definedOf(env, ctx, request)
  if (defined === null) return null
  const [loop, graph, model, place, allow] = await Promise.all([
    loopJudged(env, ctx, request, agent, seen),
    defined.kind === 'misset'
      ? { kind: 'problems' as const, problems: defined.problems }
      : graphJudged(env, ctx, graphOf(request, defined), agent, seen),
    modelJudged(env, ctx, request, agent, seen),
    env.sessions.placeOf(tenant, session),
    allowJudged(env, ctx, request),
  ])
  if (loop === null || graph === null || model === null || place.kind !== 'read') return null
  if (allow === null) return null
  const spawn = request.mode === 'spawn'
  const copy = spawn ? await env.copies.moment(tenant, session, ctx.asking) : NO_COPY
  if (copy.kind !== 'read') return null
  const isolation = await isolationOf(env, ctx, request, place.value)
  if (isolation === null) return null
  const facts: AcceptFacts = {
    mode: request.mode,
    permitted: true,
    dispatcher,
    agentType,
    open,
    maxOpen: env.limits.maxOpen,
    contextCopy: copy.value.kind === 'moment' ? 'given' : copy.value.kind,
    loop: loop.fact,
    model: model.fact,
    allow: allow.fact,
    place: place.value.kind,
    isolation: isolation.fact === 'refused' ? isolation.reason : isolation.fact,
    graph,
    definition: definitionFact(request, defined),
  }
  const context = copy.value.kind === 'moment' ? copy.value.moment : null
  return { facts, agent, context, loop, model, allow, place: place.value, isolation, defined }
}

const UNSETTLED =
  'this conversation has a tool call that is not answered yet, so it has no moment to fork at now'

/** What is wrong is said only with the refusal it explains: each place of a graph on its own line. */
function refusalOf(
  decision: Extract<AcceptDecision, { kind: 'refuse' }>,
  judged: Judged,
  ctx: CallContext,
) {
  const { reason } = decision
  if (reason === 'context-unavailable' && ctx.asking === null)
    return { kind: 'refused', reason, detail: UNSETTLED } as const
  if ('problems' in decision)
    return { kind: 'refused', reason, detail: decision.problems.join('\n') } as const
  if ('detail' in decision) return { kind: 'refused', reason, detail: decision.detail } as const
  const { loop, model, allow, place, isolation } = judged
  if (isolation.fact === 'refused' && reason === isolation.reason)
    return { kind: 'refused', reason, detail: isolation.detail } as const
  if (reason === 'loop-unfit' && loop.fact === 'unfit')
    return { kind: 'refused', reason, detail: loop.detail } as const
  if (reason === 'model-unfit' && model.fact === 'unfit')
    return { kind: 'refused', reason, detail: model.detail } as const
  if (reason === 'allow-unfit' && allow.fact === 'unfit')
    return { kind: 'refused', reason, detail: allow.detail } as const
  if (reason === 'place-unusable' && place.kind === 'unusable')
    return { kind: 'refused', reason, detail: place.detail } as const
  return { kind: 'refused', reason } as const
}

type Offer = Readonly<{ offer: Dispatch }>

function sameModel(request: DispatchRequest, known: Dispatch): boolean {
  if (request.mode === 'workflow') return true
  const { model = null, effort = null } = request
  const named = model === null || model === known.model?.name
  return named && (effort === null || effort === known.model?.reasoningEffort)
}

/** A dispatch already registered keeps the definition, the loop and the shape it was accepted with: nothing is judged again, and asking for another is another request. */
function keptOffer(env: Environment, ctx: CallContext, request: DispatchRequest, known: Dispatch) {
  const asked = askedOf(request)
  const agent = request.mode === 'workflow' ? known.agent : (request.agent ?? known.agent)
  const isolation = askedIsolation(request) === 'own' ? known.isolation : null
  const { model, allow } = known
  const proposed = { ...candidate(env, ctx, request, known), agent, model, allow, isolation }
  if ((askedIsolation(request) === 'own') !== (known.isolation !== null)) return CONFLICT
  if (dispatchLoopKey(known.loop) !== asked.key || !sameModel(request, known)) return CONFLICT
  const shape = definitionOf(request) === null ? proposed.shape : known.shape
  if (JSON.stringify(known.shape) !== JSON.stringify(shape)) return CONFLICT
  return { offer: Object.freeze({ ...proposed, shape, loop: known.loop }) } satisfies Offer
}

async function judgedOffer(env: Environment, ctx: CallContext, request: DispatchRequest) {
  const judged = await factsOf(env, ctx, request).catch(() => null)
  if (judged === null) return UNAVAILABLE
  if (!('facts' in judged)) return judged
  const decision = decideAccept(judged.facts)
  if (decision.kind === 'refuse') return refusalOf(decision, judged, ctx)
  const model = judged.model.fact === 'unfit' ? null : judged.model.selection
  const place = judged.place.kind === 'usable' ? judged.place.place : null
  const isolation = judged.isolation.fact === 'ready' ? judged.isolation.isolation : null
  const named = judged.allow.fact === 'unfit' ? [] : judged.allow.gates
  const needed = judged.isolation.fact === 'ready' ? judged.isolation.carried : []
  const allow = eachOnce([...named, ...needed])
  const proposed = { ...candidate(env, ctx, request, judged), model, allow, place, isolation }
  const { context, defined } = judged
  if (defined.kind === 'found') {
    const { name, held } = defined
    const loop = { graph: held.graph, definition: { name, version: held.version } }
    return {
      offer: Object.freeze({ ...proposed, context, loop, shape: held.outcome }),
    } satisfies Offer
  }
  const loop = judged.loop.fact === 'fits' ? judged.loop.loop : proposed.loop
  return { offer: Object.freeze({ ...proposed, context, loop }) } satisfies Offer
}

function candidate(
  env: Environment,
  ctx: CallContext,
  request: DispatchRequest,
  { agent }: Pick<Dispatch, 'agent'>,
): Dispatch {
  const id = dispatchIdOf(ctx.tenant, ctx.session, request.call)
  const now = env.clock.now()
  const { loop, expectation, shape } = askedOf(request)
  return Object.freeze({
    id,
    tenant: ctx.tenant,
    dispatcher: ctx.session,
    call: request.call,
    callId: ctx.callId ?? null,
    mode: request.mode,
    agent,
    name: request.mode === 'workflow' ? null : (request.name ?? null),
    instruction: request.instruction,
    expectation,
    shape,
    context: null,
    place: null,
    isolation: null,
    allow: [],
    session: env.sessions.sessionOf(ctx.tenant, id),
    state: 'accepted',
    report: null,
    failure: null,
    landing: null,
    stop: null,
    delivery: null,
    notice: null,
    isInnerStep: false,
    loop,
    model: null,
    interrupted: null,
    acceptedAt: now,
    changedAt: now,
  })
}

/** A request is judged only when its dispatch is not registered yet: asking again recalls it, whatever holds now. */
export function createAccepting(env: Environment): Pick<Dispatching, 'dispatch'> {
  return {
    async dispatch(ctx, input) {
      const parsed = dispatchRequestSchema.safeParse(input)
      if (!parsed.success) return INVALID
      const blocked = await env.permit(ctx, 'dispatch')
      if (blocked !== null) return blocked
      const request = parsed.data
      const { shape } = askedOf(request)
      const defect = shape === null ? null : reportShapeDefect(shape)
      if (defect !== null)
        return { kind: 'refused', reason: 'shape-outside-subset', detail: defect }
      const id = dispatchIdOf(ctx.tenant, ctx.session, request.call)
      const known = await env.store.dispatch(ctx.tenant, id)
      if (known.kind !== 'read') return UNAVAILABLE
      const offered =
        known.value === null
          ? await judgedOffer(env, ctx, request)
          : keptOffer(env, ctx, request, known.value)
      if (!('offer' in offered)) return offered
      const { maxOpen } = env.limits
      const asked = await meantIsolation(env, ctx, request, offered.offer)
      const answer = await env.store.accept(ctx.tenant, { dispatch: offered.offer, asked, maxOpen })
      if (answer.kind === 'unknown') return UNKNOWN
      if (answer.kind === 'rolled-back') return notWritten(answer)
      const result = answer.value
      if (result.kind === 'conflict') return CONFLICT
      if (result.kind === 'refused') return { kind: 'refused', reason: result.reason }
      const dispatch = await env.afterSteps(ctx.tenant, result.dispatch)
      const { failure } = dispatch
      if (failure?.cause === 'copies-not-laid')
        return { kind: 'refused', reason: failure.cause, detail: failure.detail }
      return done(dispatch, result.kind === 'recalled')
    },
  }
}
