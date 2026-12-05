import {
  decideAccept,
  dispatchRequestSchema,
  reportShapeDefect,
  type AcceptFacts,
  type AcceptRefusal,
  type CallContext,
  type Dispatch,
  type DispatchLoop,
  type DispatchRequest,
  type Dispatching,
} from '@omne-harness/dispatch-contract'
import { INVALID, UNAVAILABLE, UNKNOWN, done, type Environment } from './answers.ts'
import { dispatchIdOf } from './identity.ts'
import type { ContextMoment, PortRead } from './ports.ts'

const NO_COPY: PortRead<ContextMoment> = { kind: 'read', value: { kind: 'none' } }
const CONFLICT = { kind: 'refused', reason: 'conflict' } as const

/** The loop a request names, as judged: none named, the loop to register, or what is missing. */
type LoopJudged =
  | Readonly<{ fact: 'none' }>
  | Readonly<{ fact: 'fits'; loop: DispatchLoop }>
  | Readonly<{ fact: 'unfit'; detail: string }>
const NO_LOOP: LoopJudged = { fact: 'none' }

type Judged = Readonly<{ facts: AcceptFacts; context: string | null; loop: LoopJudged }>

/** A loop is judged against a definition the tenant sees (`seen`); without one the refusal is of the definition. Null: not readable now. */
async function loopJudged(
  env: Environment,
  ctx: CallContext,
  request: DispatchRequest,
  seen: boolean,
): Promise<LoopJudged | null> {
  const name = request.loop ?? null
  if (name === null || !seen) return NO_LOOP
  const asked = { loop: name, agent: request.agent }
  const fit = await env.definitions.loopFit(ctx.tenant, asked, ctx.session)
  if (fit.kind !== 'read') return null
  return fit.value.kind === 'fits'
    ? { fact: 'fits', loop: { name, basis: fit.value.basis } }
    : { fact: 'unfit', detail: fit.value.detail }
}

async function factsOf(
  env: Environment,
  ctx: CallContext,
  request: DispatchRequest,
): Promise<Judged | null> {
  const { tenant, session } = ctx
  const [row, type, open] = await Promise.all([
    env.sessions.row(tenant, session),
    env.definitions.typeOf(tenant, request.agent, session),
    env.store.openOf(tenant, session),
  ])
  if (row.kind !== 'read' || type.kind !== 'read' || open.kind !== 'read') return null
  const loop = await loopJudged(env, ctx, request, type.value !== null)
  if (loop === null) return null
  const spawn = request.mode === 'spawn'
  const copy = spawn ? await env.copies.moment(tenant, session, ctx.asking) : NO_COPY
  if (copy.kind !== 'read') return null
  const facts: AcceptFacts = {
    mode: request.mode,
    permitted: true,
    dispatcher: row.value ?? { deepest: false, archived: true },
    agentType: type.value,
    open: open.value,
    maxOpen: env.limits.maxOpen,
    contextCopy: copy.value.kind === 'moment' ? 'given' : copy.value.kind,
    loop: loop.fact,
  }
  return { facts, context: copy.value.kind === 'moment' ? copy.value.moment : null, loop }
}

/** What is missing is said only with the refusal it explains. */
function refusalOf(reason: AcceptRefusal, loop: LoopJudged) {
  return reason === 'loop-unfit' && loop.fact === 'unfit'
    ? ({ kind: 'refused', reason, detail: loop.detail } as const)
    : ({ kind: 'refused', reason } as const)
}

type Offer = Readonly<{ offer: Dispatch }>

/** A dispatch already registered keeps the loop and the shape it was accepted with: nothing is judged again, and naming another is another request. */
function keptOffer(proposed: Dispatch, known: Dispatch, request: DispatchRequest) {
  if (known.loop?.name !== (request.loop ?? undefined)) return CONFLICT
  if (JSON.stringify(known.shape) !== JSON.stringify(proposed.shape)) return CONFLICT
  return { offer: Object.freeze({ ...proposed, loop: known.loop }) } satisfies Offer
}

async function judgedOffer(
  env: Environment,
  ctx: CallContext,
  request: DispatchRequest,
  proposed: Dispatch,
) {
  const judged = await factsOf(env, ctx, request).catch(() => null)
  if (judged === null) return UNAVAILABLE
  const decision = decideAccept(judged.facts)
  if (decision.kind === 'refuse') return refusalOf(decision.reason, judged.loop)
  const loop = judged.loop.fact === 'fits' ? judged.loop.loop : null
  return { offer: Object.freeze({ ...proposed, context: judged.context, loop }) } satisfies Offer
}

function candidate(env: Environment, ctx: CallContext, request: DispatchRequest): Dispatch {
  const id = dispatchIdOf(ctx.tenant, ctx.session, request.call)
  const now = env.clock.now()
  return Object.freeze({
    id,
    tenant: ctx.tenant,
    dispatcher: ctx.session,
    call: request.call,
    mode: request.mode,
    agent: request.agent,
    instruction: request.instruction,
    expectation: request.expectation ?? null,
    shape: request.shape ?? null,
    context: null,
    session: env.sessions.sessionOf(ctx.tenant, id),
    state: 'accepted',
    report: null,
    failure: null,
    stop: null,
    delivery: null,
    notice: null,
    loop: null,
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
      const defect = request.shape == null ? null : reportShapeDefect(request.shape)
      if (defect !== null)
        return { kind: 'refused', reason: 'shape-outside-subset', detail: defect }
      const proposed = candidate(env, ctx, request)
      const known = await env.store.dispatch(ctx.tenant, proposed.id)
      if (known.kind !== 'read') return UNAVAILABLE
      const offered =
        known.value === null
          ? await judgedOffer(env, ctx, request, proposed)
          : keptOffer(proposed, known.value, request)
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
