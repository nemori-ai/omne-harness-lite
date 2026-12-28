import type { Context } from '@deepseek-ai/cordis'
import type { Access, LoopAsks, LoopFacts } from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { ModelKind } from '@omne-harness/model-contract'
import { modelProfilesKey } from '@omne-harness/model-cordis-contract/cordis'
import { sourcedEntriesOf, type SourcedEntries } from '../../entry/tool-entry-sources.ts'
import { releaseOf, type ToolRelease } from '../../entry/tool-release.ts'
import { currentHeldTool, type CurrentHeldTool } from '../tool-host/held-current.ts'
import { WORKFLOW_CATEGORY, usableWorkflows } from '../dispatch/workflows.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'
import { turnOfAccess } from '../tenant-assets/turn.ts'
import { agentDefinitionCatalogKey } from './definition-catalog.ts'
import type { DefinitionAsker } from './definition-mappings.ts'

export type LoopFactsAsker = Readonly<{
  principal: unknown
  tenant: TenantId
  turn?: DefinitionAsker['turn']
}>

const SOURCE = {
  owner: '@omne-harness/harness-server',
  record: 'loop-fit',
  revision: '1',
  digest: 'loop-fit',
} as const

async function visibleOf(ctx: Context, asker: LoopFactsAsker, asked: readonly string[]) {
  const catalog = ctx.get(agentDefinitionCatalogKey)
  const seen: string[] = []
  for (const name of asked) {
    const listing = await catalog?.listingOf(asker.tenant, name, asker.turn)
    if (listing === undefined) return undefined
    if (listing !== null) seen.push(name)
  }
  return seen
}

async function choosableOf(ctx: Context, asker: LoopFactsAsker, asked: readonly ModelKind[]) {
  if (asked.length === 0) return []
  const profiles = ctx.get(modelProfilesKey, false)
  if (profiles === undefined) return undefined
  const { principal, tenant } = asker
  const kinds: ModelKind[] = []
  for (const kind of asked) {
    const required = { kind, source: SOURCE }
    const read = await profiles
      .list({ principal, tenant, selected: null, required })
      .catch(() => undefined)
    if (read === undefined || 'failure' in read) return undefined
    if (read.ok.choices.some(choice => choice.kind === 'resolved' && choice.selectable))
      kinds.push(kind)
  }
  return kinds
}

type FinderPorts = Readonly<{
  release(): ToolRelease
  sourced: Pick<SourcedEntries, 'entry'>
  held(name: string): Promise<CurrentHeldTool>
}>

/** Of the tools asked, those `Tools` finds for this asker now: of the release, listed by a source, or held by the tenant; undefined while that cannot be read. */
export async function toolsFound(
  { release: releaseNow, sourced, held }: FinderPorts,
  access: Access<unknown>,
  asked: readonly string[],
): Promise<readonly string[] | undefined> {
  const release = releaseNow()
  if (release.kind !== 'trusted') return undefined
  const official = new Set(release.manifest.entries.map(({ asset }) => asset.name))
  const found: string[] = []
  for (const name of asked) {
    const known = official.has(name) || sourced.entry(access, name) !== undefined
    const tenants = known ? null : await held(name)
    if (tenants?.kind === 'unavailable') return undefined
    if (known || tenants?.kind === 'held') found.push(name)
  }
  return found
}

async function foundOf(ctx: Context, asker: LoopFactsAsker, asked: readonly string[]) {
  if (asked.length === 0) return []
  const { principal, tenant, turn = null } = asker
  const access = { principal, tenant }
  const ports = {
    release: () => releaseOf(ctx),
    sourced: sourcedEntriesOf(ctx),
    held: (name: string) => currentHeldTool(ctx, access, name, turn),
  }
  return toolsFound(ports, access, asked)
}

async function runnableOf(ctx: Context, tenant: TenantId, asked: readonly string[]) {
  if (asked.length === 0) return []
  const layers = await askerLayersOf(ctx, WORKFLOW_CATEGORY)({ tenant })
  return layers === undefined ? undefined : usableWorkflows(layers, asked)
}

/** Of what a loop asks, what the asker is given now; undefined while that cannot be read: a fit that cannot be judged is no fit. */
export async function loopFactsOf(
  ctx: Context,
  asker: LoopFactsAsker,
  asks: LoopAsks,
): Promise<LoopFacts | undefined> {
  const names = await visibleOf(ctx, asker, asks.definitions)
  if (names === undefined) return undefined
  const kinds = await choosableOf(ctx, asker, asks.modelKinds)
  if (kinds === undefined) return undefined
  const runnable = await runnableOf(ctx, asker.tenant, asks.workflows)
  if (runnable === undefined) return undefined
  const found = await foundOf(ctx, asker, asks.tools)
  if (found === undefined) return undefined
  return {
    found,
    definitions: { kind: 'listed', names },
    modelKinds: { kind: 'listed', kinds },
    workflows: { kind: 'listed', names: runnable },
  }
}

/** The same, for the session behind an access: its turn decides which definitions a workspace carries. */
export const loopFactsFor =
  (ctx: Context) =>
  (access: Access<unknown>) =>
  async (asks: LoopAsks): Promise<LoopFacts | undefined> => {
    const turn = await turnOfAccess(ctx, access)
    if (turn === undefined) return undefined
    return loopFactsOf(ctx, { ...access, ...(turn === null ? {} : { turn }) }, asks)
  }
