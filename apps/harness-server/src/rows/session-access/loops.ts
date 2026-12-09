import type { Context } from '@deepseek-ai/cordis'
import { officialLoop } from '@omne-harness/agent'
import {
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
import { loopSelection, loopSelectionText } from '@omne-harness/session-contract'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { LOOP_CATEGORY, type LoopLayers, oneLoop } from '../agent-loops/catalog.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'
import { loopFactsFor } from '../agent-adoptions/loop-facts.ts'

const UNAVAILABLE = Object.freeze({ kind: 'unavailable' as const })

type Held = Pick<ResolvedLoop, 'version' | 'definition'>
type Found = Held | Exclude<LoopTargetCheck, { kind: 'selectable' }>

/** An official loop, or the loop definition the tenant holds, enabled, in its own layers; a workspace's are not. */
async function heldLoop(layers: LoopLayers | undefined, name: string): Promise<Found> {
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
  if ('kind' in held) return held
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
      const chosen = loopSelection(work.ok)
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
