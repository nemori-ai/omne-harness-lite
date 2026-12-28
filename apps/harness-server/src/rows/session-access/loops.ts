import type { Context } from '@deepseek-ai/cordis'
import { LIVE_LOOP, officialLoop } from '@omne-harness/agent'
import { CALL_PURPOSE } from '@omne-harness/live-adapters'
import {
  LIVE_LOOP_NAME,
  LOOP_DEFINITION_CATALOG,
  definitionLoopStanding,
  loopFit,
  loopGraphNeeds,
  loopLackText,
  withLoopFacts,
  type Access,
  type Adoption,
  type LoopAsks,
  type LoopFacts,
  type LoopStanding,
  type ResolvedLoop,
} from '@omne-harness/agent-contract'
import { agentAdoptionsKey } from '@omne-harness/agent-cordis-contract/cordis'
import type { LoopSelections, LoopTargetCheck, LoopTargets } from '@omne-harness/session-access'
import {
  loopSelection,
  loopSelectionText,
  type SessionLoopSelection,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { LOOP_CATEGORY, type LoopLayers, oneLoop } from '../agent-loops/catalog.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'
import { loopFactsFor } from '../agent-adoptions/loop-facts.ts'

const UNAVAILABLE = Object.freeze({ kind: 'unavailable' as const })
const NO_LOOP: SessionLoopSelection = Object.freeze({ kind: 'none' })

type Held = Pick<ResolvedLoop, 'version' | 'definition'>
type Found = Held | Exclude<LoopTargetCheck, { kind: 'selectable' }>

/** An official loop, or the loop definition the tenant holds, enabled, in its own layers; a workspace's are not. */
async function heldLoop(layers: LoopLayers | undefined, name: string): Promise<Found> {
  if (name === LIVE_LOOP_NAME) return { kind: 'refused', reason: 'unknown-name', detail: null }
  const official = officialLoop(name)
  if (official !== undefined) return official
  if (layers === undefined) return UNAVAILABLE
  const one = await oneLoop(layers, name)
  if (!('ok' in one)) return UNAVAILABLE
  if (one.ok === null) return { kind: 'refused', reason: 'unknown-name', detail: null }
  if (one.ok.kind === 'disabled') return { kind: 'refused', reason: 'disabled', detail: null }
  return { version: one.ok.version, definition: one.ok.definition }
}

/** Whether a session may select the name: the tenant can take the loop, and it fits the Agent definition of the session (`standing`; undefined: not readable now) with what the moment gives of what it asks (`facts`). */
export async function loopTarget(
  layers: LoopLayers | undefined,
  name: string,
  standing: LoopStanding | undefined,
  facts: (asks: LoopAsks) => Promise<LoopFacts | undefined>,
): Promise<LoopTargetCheck> {
  if (standing === undefined) return UNAVAILABLE
  const held = await heldLoop(layers, name)
  return 'kind' in held ? held : fittingLoop(name, held, standing, facts)
}

async function fittingLoop(
  name: string,
  held: Held,
  standing: LoopStanding,
  facts: (asks: LoopAsks) => Promise<LoopFacts | undefined>,
): Promise<LoopTargetCheck> {
  const needs = loopGraphNeeds(held.definition.graph, LOOP_DEFINITION_CATALOG)
  const given = await facts(needs)
  if (given === undefined) return UNAVAILABLE
  const fit = loopFit(name, needs, withLoopFacts(standing, given))
  if (fit.fits) {
    const basis = {
      owner: 'agent-loops',
      record: name,
      revision: held.version,
      digest: held.version,
    }
    return { kind: 'selectable', basis }
  }
  const reason = fit.lacks.some(lack => lack.what === 'scope') ? 'not-allowed' : 'unfit'
  return { kind: 'refused', reason, detail: fit.lacks.map(loopLackText).join('; ') }
}

/** How the Agent definition of this adoption stands to loops, as Agent's adoptions resolve it now. */
export function loopStandingOf(ctx: Context) {
  return async (asked: Access<unknown> & Readonly<{ adoption: Adoption }>) => {
    const resolved = await ctx.get(agentAdoptionsKey)?.resolve(asked)
    return resolved !== undefined && 'ok' in resolved
      ? definitionLoopStanding(resolved.ok.definition)
      : undefined
  }
}

type Asked = Parameters<LoopTargets['check']>[0]

export function callLoopCheck(ctx: Context) {
  const standingOf = loopStandingOf(ctx)
  const factsFor = loopFactsFor(ctx)
  return async ({
    principal,
    tenant,
    definition,
  }: Omit<Asked, 'name'>): Promise<LoopTargetCheck> => {
    const standing = await standingOf({ principal, tenant, adoption: definition })
    return standing === undefined
      ? UNAVAILABLE
      : fittingLoop(LIVE_LOOP_NAME, LIVE_LOOP, standing, factsFor({ principal, tenant }))
  }
}

type Chooser = Pick<WorkSnapshot, 'creation'>

/** The loop a session has chosen. The loop of calls is no choice: only the front of a call runs it, so any other session that has it chose none. */
export const notOfCalls = (chosen: SessionLoopSelection, { creation }: Chooser) =>
  chosen.kind === 'named' && chosen.name === LIVE_LOOP_NAME && creation.purpose !== CALL_PURPOSE
    ? NO_LOOP
    : chosen

export const chosenLoop = (work: Parameters<typeof loopSelection>[0] & Chooser) =>
  notOfCalls(loopSelection(work), work)

export function loopTargets(ctx: Context): LoopTargets {
  const layersOf = askerLayersOf(ctx, LOOP_CATEGORY)
  const standingOf = loopStandingOf(ctx)
  const factsFor = loopFactsFor(ctx)
  return {
    check: async ({ principal, tenant, name, definition }) =>
      loopTarget(
        await layersOf({ tenant }),
        name,
        await standingOf({ principal, tenant, adoption: definition }),
        factsFor({ principal, tenant }),
      ),
  }
}

// Session lets the access plugin's intake face read the model but not the work, so the work is
// read here as the coordinator reads it, for the login the access plugin admitted.
export function loopSelections(ctx: Context): LoopSelections {
  const readWork = sessionWorkReaderOf(ctx)
  return {
    async read(access) {
      const work = await readWork(access)
      if (work === undefined) return UNAVAILABLE
      if ('failure' in work) return { kind: 'refused', failure: work.failure }
      const { definition, revision } = work.ok
      const chosen = chosenLoop(work.ok)
      return {
        kind: 'read',
        loop: loopSelectionText(chosen),
        selected: chosen.kind,
        revision: String(revision),
        definition: definition.adopted,
      }
    },
  }
}
