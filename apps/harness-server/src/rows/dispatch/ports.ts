import type {
  AgentDefinitions,
  ContextCopies,
  DispatchAuthority,
  DispatchReports,
  DispatchSessions,
  ModelChoices,
  ReportWaits,
  WorkflowHeld,
} from '@omne-harness/dispatch'
import { sessionOfDispatch } from '@omne-harness/dispatch-session'
import type { PrincipalVerifier } from '@omne-harness/identity'
import {
  loopFit,
  loopGraphDispatches,
  loopGraphNeeds,
  loopGraphProblemText,
  loopLackText,
  parseLoopGraph,
  withLoopFacts,
  withStepModels,
  type LoopAsks,
  type LoopData,
  type LoopFacts,
  type LoopStanding,
} from '@omne-harness/agent-contract'
import { WORKFLOW_NODE_CATALOG, workflowGraphDefects } from '@omne-harness/dispatch-tools'
import type { GraphFact, SessionRef, TenantId } from '@omne-harness/dispatch-contract'
import type { ModelTargetCheck, ModelTargets } from '@omne-harness/session-access'
import type { SessionId } from '@omne-harness/session-contract'
import { tenantCodec, type TenantId as LegalTenant } from '@omne-harness/legal-identity'
import type { AgentDefinitionCatalog } from '../agent-adoptions/definition-catalog.ts'
import type { LoopLayers } from '../agent-loops/catalog.ts'
import { loopTarget } from '../session-access/loops.ts'
import { oneWorkflow } from './workflows.ts'
import { verifySessionWork } from '../tool-runtime/session-work.ts'
import type { DispatcherTurns, DispatchHolder } from './holder.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
const UNKNOWN = { kind: 'unknown' } as const

/** The session port as it is mounted now. While the adapter row is not started every read is unavailable and no write is made. */
async function workflowFit(
  graph: unknown,
  standing: LoopStanding,
  facts: (asks: LoopAsks) => Promise<LoopFacts | undefined>,
): Promise<GraphFact | undefined> {
  const parsed = parseLoopGraph(graph, WORKFLOW_NODE_CATALOG)
  if (!('ok' in parsed))
    return { kind: 'problems', problems: parsed.failure.map(loopGraphProblemText) }
  const defects = workflowGraphDefects(parsed.ok)
  if (defects.length > 0) return { kind: 'problems', problems: defects }
  const needs = loopGraphNeeds(graph as LoopData, WORKFLOW_NODE_CATALOG)
  const given = await facts(needs)
  if (given === undefined) return undefined
  const fit = loopFit('the workflow', needs, withLoopFacts(standing, given))
  if (!fit.fits) return { kind: 'problems', problems: fit.lacks.map(loopLackText) }
  return { kind: 'fits', layers: loopGraphDispatches(parsed.ok) ? 2 : 1 }
}

export function lateSessions(holder: DispatchHolder): DispatchSessions {
  return {
    sessionOf: sessionOfDispatch,
    row: (...input) => holder.sessions?.row(...input) ?? Promise.resolve(UNAVAILABLE),
    modelOf: (...input) => holder.sessions?.modelOf(...input) ?? Promise.resolve(UNAVAILABLE),
    placeOf: (...input) => holder.sessions?.placeOf(...input) ?? Promise.resolve(UNAVAILABLE),
    create: (...input) => holder.sessions?.create(...input) ?? Promise.resolve(UNKNOWN),
    wasMade: (...input) => holder.sessions?.wasMade(...input) ?? Promise.resolve('unknown'),
    startFate: (...input) => holder.sessions?.startFate(...input) ?? Promise.resolve(UNAVAILABLE),
    send: (...input) => holder.sessions?.send(...input) ?? Promise.resolve(UNKNOWN),
    cancelStart: (...input) =>
      holder.sessions?.cancelStart(...input) ?? Promise.resolve({ kind: 'unknown' } as const),
  }
}

export function lateDefaultModels(holder: DispatchHolder): ModelChoicePorts['defaultOf'] {
  return (...input) => holder.defaultModels?.(...input) ?? Promise.resolve(undefined)
}

/** The teller as it is mounted now. While it is not, the event stays owed. */
export function lateReports(holder: DispatchHolder): DispatchReports {
  return { told: dispatch => holder.reports?.told(dispatch) ?? Promise.resolve(UNAVAILABLE) }
}

export function lateWaits(holder: DispatchHolder): ReportWaits {
  return { hand: (...input) => holder.waits?.hand(...input) ?? Promise.resolve('unreadable') }
}

export type AuthorityPorts = Readonly<{
  verifier(): PrincipalVerifier | undefined
  /** The system principal of dispatch: the adapter rows read the registry as it. */
  system(): unknown
}>

/** A caller acts as a session when it is the verified work principal of that session in that tenant. */
export function createDispatchAuthority(ports: AuthorityPorts): DispatchAuthority {
  return {
    async decide(ctx, action) {
      const system = ports.system()
      if (system !== undefined && ctx.subject === system)
        return action === 'read' ? 'permitted' : 'denied'
      const tenant = tenantCodec.parse(ctx.tenant)
      if (!tenant.ok) return 'denied'
      const work = await verifySessionWork(ports.verifier(), ctx.subject, tenant.value)
      if (work.kind === 'unavailable') return 'unavailable'
      return work.kind === 'session' && work.session === ctx.session ? 'permitted' : 'denied'
    },
  }
}

const UNFIT: Readonly<Record<'unknown-name' | 'disabled', (loop: string) => string>> = {
  'unknown-name': loop => `no loop definition is named ${loop} for this tenant`,
  disabled: loop => `the loop definition ${loop} is disabled`,
}

/** `turns`: the turn of the dispatching session, so the definitions of its workspace are seen too. `loops`: the loop layers of a tenant. */
export function definitionsOf(
  catalog: () => Pick<AgentDefinitionCatalog, 'listingOf' | 'loopStandingOf'> | undefined,
  turns?: () => DispatcherTurns | null,
  loops: (tenant: LegalTenant) => Promise<LoopLayers | undefined> = async () => undefined,
  facts: (
    tenant: LegalTenant,
    dispatcher: string,
    turn: Parameters<AgentDefinitionCatalog['loopStandingOf']>[2] | null,
    asks: LoopAsks,
  ) => Promise<LoopFacts | undefined> = async () => undefined,
  workflows: (tenant: LegalTenant) => Promise<LoopLayers | undefined> = async () => undefined,
): AgentDefinitions {
  const turnOf = async (tenant: LegalTenant, dispatcher: SessionRef) =>
    turns === undefined ? null : await turns()?.(tenant, dispatcher)
  const standingAt = async (tenant: TenantId, agent: string, dispatcher: SessionRef) => {
    const legal = tenantCodec.parse(tenant)
    const listing = catalog()
    if (listing === undefined || !legal.ok) return undefined
    const turn = await turnOf(legal.value, dispatcher)
    if (turn === undefined) return undefined
    const standing = await listing.loopStandingOf(legal.value, agent, turn ?? undefined)
    if (standing === null || standing === undefined) return undefined
    const given = (asks: LoopAsks) => facts(legal.value, dispatcher, turn, asks)
    return { tenant: legal.value, standing, given }
  }
  return {
    async loopFit(tenant, { loop, agent }, dispatcher) {
      const at = await standingAt(tenant, agent, dispatcher)
      if (at === undefined) return UNAVAILABLE
      const check = await loopTarget(await loops(at.tenant), loop, at.standing, at.given)
      if (check.kind === 'unavailable') return UNAVAILABLE
      if (check.kind === 'selectable')
        return { kind: 'read', value: { kind: 'fits', basis: check.basis } }
      const { reason } = check
      const detail =
        reason === 'unknown-name' || reason === 'disabled'
          ? UNFIT[reason](loop)
          : (check.detail ?? reason)
      return { kind: 'read', value: { kind: 'unfit', detail } }
    },
    async graphFit(tenant, { graph, agent }, dispatcher) {
      const at = await standingAt(tenant, agent, dispatcher)
      if (at === undefined) return UNAVAILABLE
      const fit = await workflowFit(graph, at.standing, at.given)
      return fit === undefined ? UNAVAILABLE : { kind: 'read', value: fit }
    },
    async workflowOf(tenant, name, models) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return { kind: 'read', value: null }
      const layers = await workflows(legal.value)
      const one = layers === undefined ? undefined : await oneWorkflow(layers, name)
      if (one === undefined || !('ok' in one)) return UNAVAILABLE
      if (one.ok?.kind !== 'held') return { kind: 'read', value: null }
      const { version, definition } = one.ok
      const { input, outcome } = definition
      const set = withStepModels(WORKFLOW_NODE_CATALOG, definition.graph as LoopData, models)
      if ('problems' in set) return { kind: 'read', value: set }
      const { graph } = set
      return { kind: 'read', value: { version, graph, input, outcome } as WorkflowHeld }
    },
    async typeOf(tenant, name, dispatcher) {
      const legal = tenantCodec.parse(tenant)
      const listing = catalog()
      if (listing === undefined) return UNAVAILABLE
      if (!legal.ok) return { kind: 'read', value: null }
      const turn = await turnOf(legal.value, dispatcher)
      if (turn === undefined) return UNAVAILABLE
      const seen = await listing.listingOf(legal.value, name, turn ?? undefined)
      if (seen === undefined) return UNAVAILABLE
      return { kind: 'read', value: seen?.type ?? null }
    },
  }
}

/** The context copies as they are mounted now: unreadable while the row that knows Session is not started. */
export function lateCopies(holder: DispatchHolder): ContextCopies {
  return {
    moment: (...input) => holder.copies?.moment(...input) ?? Promise.resolve(UNAVAILABLE),
  }
}

export type ModelChoicePorts = Readonly<{
  targets(): ModelTargets | undefined
  defaultOf(
    tenant: LegalTenant,
    agent: string,
    dispatcher: SessionRef,
  ): Promise<string | null | undefined>
}>

const unfit = (detail: string) => ({ kind: 'read', value: { kind: 'unfit', detail } }) as const

async function checked(
  targets: ModelTargets,
  input: Parameters<ModelTargets['check']>[0],
): Promise<ModelTargetCheck> {
  try {
    return await targets.check(input)
  } catch {
    return { kind: 'unavailable' }
  }
}

export function modelChoicesOf(ports: ModelChoicePorts): ModelChoices {
  return {
    async check(ctx, { route, effort, agent, forked }) {
      const legal = tenantCodec.parse(ctx.tenant)
      const targets = ports.targets()
      if (!legal.ok || targets === undefined) return UNAVAILABLE
      const tenant = legal.value
      const name = route ?? (await ports.defaultOf(tenant, agent, ctx.session))
      if (name === undefined) return UNAVAILABLE
      if (name === null)
        return unfit(`the agent definition ${agent} names no model to set the reasoning effort on`)
      const session = forked ? { session: ctx.session as unknown as SessionId } : {}
      const principal = ctx.subject as Parameters<ModelTargets['check']>[0]['principal']
      const target = await checked(targets, { principal, tenant, route: name, ...session })
      if (target.kind === 'unavailable') return UNAVAILABLE
      if (target.kind === 'refused')
        return unfit(`model ${name} is not selectable: ${target.reason}`)
      if (effort !== null && target.reasoningEfforts?.includes(effort) !== true)
        return unfit(`model ${name} does not support the reasoning effort ${effort}`)
      return { kind: 'read', value: { kind: 'fits', name, basis: target.basis } }
    },
  }
}
