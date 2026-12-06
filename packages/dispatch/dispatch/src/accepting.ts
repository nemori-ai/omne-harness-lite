import {
  decideAccept,
  dispatchLoopKey,
  dispatchRequestSchema,
  reportShapeDefect,
  type AcceptDecision,
  type AcceptFacts,
  type CallContext,
  type Dispatch,
  type DispatchRequest,
  type Dispatching,
  type NamedLoop,
} from '@omne-harness/dispatch-contract'
import { INVALID, UNAVAILABLE, UNKNOWN, done, type Environment } from './answers.ts'
import { dispatchIdOf } from './identity.ts'
import type { ContextMoment, PortRead } from './ports.ts'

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

type Judged = Readonly<{
  facts: AcceptFacts
  agent: string
  context: string | null
  loop: LoopJudged
}>

/** What a request asks for besides its definition: a workflow hands in a graph, and names no loop, expectation or shape. */
const askedOf = (request: DispatchRequest) =>
  request.mode === 'workflow'
    ? { loop: { graph: request.graph }, name: null, expectation: null, shape: null }
    : {
        loop: null,
        name: request.loop ?? null,
        expectation: request.expectation ?? null,
        shape: request.shape ?? null,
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

async function graphJudged(
  env: Environment,
  ctx: CallContext,
  request: DispatchRequest,
  agent: string,
  seen: boolean,
): Promise<AcceptFacts['graph'] | null> {
  if (request.mode !== 'workflow' || !seen) return NO_GRAPH
  const asked = { graph: request.graph, agent }
  const fit = await env.definitions.graphFit(ctx.tenant, asked, ctx.session)
  return fit.kind === 'read' ? fit.value : null
}

async function dispatcherOf(env: Environment, ctx: CallContext, request: DispatchRequest) {
  const { tenant, session } = ctx
  const [row, open] = await Promise.all([
    env.sessions.row(tenant, session),
    env.store.openOf(tenant, session),
  ])
  if (row.kind !== 'read' || open.kind !== 'read') return null
  const dispatcher = row.value
  if (dispatcher === null) return GONE
  const agent = request.mode === 'workflow' ? dispatcher.agent : request.agent
  const type = await env.definitions.typeOf(tenant, agent, session)
  if (type.kind !== 'read') return null
  return { dispatcher, open: open.value, agent, agentType: type.value }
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
  const [loop, graph] = await Promise.all([
    loopJudged(env, ctx, request, agent, seen),
    graphJudged(env, ctx, request, agent, seen),
  ])
  if (loop === null || graph === null) return null
  const spawn = request.mode === 'spawn'
  const copy = spawn ? await env.copies.moment(tenant, session, ctx.asking) : NO_COPY
  if (copy.kind !== 'read') return null
  const facts: AcceptFacts = {
    mode: request.mode,
    permitted: true,
    dispatcher,
    agentType,
    open,
    maxOpen: env.limits.maxOpen,
    contextCopy: copy.value.kind === 'moment' ? 'given' : copy.value.kind,
    loop: loop.fact,
    graph,
  }
  const context = copy.value.kind === 'moment' ? copy.value.moment : null
  return { facts, agent, context, loop }
}

/** What is wrong is said only with the refusal it explains: each place of a graph on its own line. */
function refusalOf(decision: Extract<AcceptDecision, { kind: 'refuse' }>, loop: LoopJudged) {
  const { reason } = decision
  if ('problems' in decision)
    return { kind: 'refused', reason, detail: decision.problems.join('\n') } as const
  return reason === 'loop-unfit' && loop.fact === 'unfit'
    ? ({ kind: 'refused', reason, detail: loop.detail } as const)
    : ({ kind: 'refused', reason } as const)
}

type Offer = Readonly<{ offer: Dispatch }>

/** A dispatch already registered keeps the definition, the loop and the shape it was accepted with: nothing is judged again, and asking for another is another request. */
function keptOffer(env: Environment, ctx: CallContext, request: DispatchRequest, known: Dispatch) {
  const asked = askedOf(request)
  const proposed = candidate(
    env,
    ctx,
    request,
    request.mode === 'workflow' ? known.agent : request.agent,
  )
  const name = asked.name === null ? null : { name: asked.name }
  if (dispatchLoopKey(known.loop) !== dispatchLoopKey(asked.loop ?? name)) return CONFLICT
  if (JSON.stringify(known.shape) !== JSON.stringify(proposed.shape)) return CONFLICT
  return { offer: Object.freeze({ ...proposed, loop: known.loop }) } satisfies Offer
}

async function judgedOffer(env: Environment, ctx: CallContext, request: DispatchRequest) {
  const judged = await factsOf(env, ctx, request).catch(() => null)
  if (judged === null) return UNAVAILABLE
  if (!('facts' in judged)) return judged
  const decision = decideAccept(judged.facts)
  if (decision.kind === 'refuse') return refusalOf(decision, judged.loop)
  const proposed = candidate(env, ctx, request, judged.agent)
  const loop = judged.loop.fact === 'fits' ? judged.loop.loop : proposed.loop
  return { offer: Object.freeze({ ...proposed, context: judged.context, loop }) } satisfies Offer
}

function candidate(
  env: Environment,
  ctx: CallContext,
  request: DispatchRequest,
  agent: string,
): Dispatch {
  const id = dispatchIdOf(ctx.tenant, ctx.session, request.call)
  const now = env.clock.now()
  const { loop, expectation, shape } = askedOf(request)
  return Object.freeze({
    id,
    tenant: ctx.tenant,
    dispatcher: ctx.session,
    call: request.call,
    mode: request.mode,
    agent,
    instruction: request.instruction,
    expectation,
    shape,
    context: null,
    session: env.sessions.sessionOf(ctx.tenant, id),
    state: 'accepted',
    report: null,
    failure: null,
    stop: null,
    delivery: null,
    notice: null,
    loop,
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
      const answer = await env.store.accept(ctx.tenant, { dispatch: offered.offer, maxOpen })
      if (answer.kind === 'unknown') return UNKNOWN
      if (answer.kind === 'rolled-back') return UNAVAILABLE
      const result = answer.value
      if (result.kind === 'conflict') return CONFLICT
      if (result.kind === 'too-many-open') return { kind: 'refused', reason: 'too-many-open' }
      const dispatch = await env.afterSteps(ctx.tenant, result.dispatch)
      return done(dispatch, result.kind === 'recalled')
    },
  }
}
