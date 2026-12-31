import type { Context } from '@deepseek-ai/cordis'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { createHash } from 'node:crypto'
import { capabilityId } from '@omne-harness/assets'
import type { TenantId } from '@omne-harness/legal-identity'
import { MCP_SOURCE_PREFIX } from '@omne-harness/mcp-bridge'
import { mcpEndpointGates } from '@omne-harness/mcp-contract'
import { residentToolFacts } from '@omne-harness/tool-contract'
import type {
  DurableEvidence,
  FreezeVerdict,
  ResidentAdoption,
  ResidentSegment,
  ResidentTool,
  SessionAccess,
  SessionFailure,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import { residentSkillLine, residentSkillsText } from '@omne-harness/skill'
import { skillBodyContract } from '@omne-harness/skill-contract'
import {
  sameBindingKey,
  shapeOf,
  type ToolAuthority,
  type ToolBindingKey,
  type ToolSourceEntry,
} from '@omne-harness/tool-contract/provider'
import {
  ToolBindingsService,
  ToolGenerationsService,
  toolBindingsKey,
  toolGenerationsKey,
} from '@omne-harness/tool-cordis-contract/cordis'
import { listedEntry, sourcedEntriesOf } from '../../entry/tool-entry-sources.ts'
import { releaseOf, type ToolRelease } from '../../entry/tool-release.ts'
import { TOOL_RELEASE_FILE } from '../../entry/tool-release-manifest.ts'
import type { ResidentReference } from '../agent-adoptions/definition-mappings.ts'
import { TOOL_CATEGORY } from '../agent-adoptions/entry.ts'
import { ResidentEndpointsService, residentEndpointsKey } from '../mcp/resident-endpoints.ts'
import { SessionSkillsService, sessionSkillsKey } from '../skills/session-skills.ts'
import { candidateOfRevision } from '../tenant-assets/layers.ts'
import type { Turn } from '../tenant-assets/turn.ts'
import { currentHeldTool } from '../tool-host/held-current.ts'
import { HELD_TOOL_OWNER, heldToolAuthority } from '../tool-host/held-tools.ts'
import { createAdoptionPlanner, type AdoptionDefinition } from './planner.ts'

const OWNER = '@omne-harness/harness-server'

type Trusted = Extract<ToolRelease, { kind: 'trusted' }>
export type PlannedResidents = ResidentAdoption & Readonly<{ verdict?: FreezeVerdict }>
export type ResidentsAnswer = Outcome<PlannedResidents, SessionFailure>

const unavailable = (diagnostic: string): Outcome<never, SessionFailure> =>
  fail({ kind: 'unavailable', owner: OWNER, diagnostic: `resident tools: ${diagnostic}` })

export const NO_RESIDENTS: ResidentAdoption = Object.freeze({
  residents: Object.freeze([]),
  keys: Object.freeze([]),
})

export function releaseDefinitionOf(
  release: Trusted,
  capability: string,
): AdoptionDefinition | undefined {
  const entry = release.manifest.entries.find(candidate => candidate.asset.name === capability)
  if (entry === undefined) return undefined
  const { adoption } = entry.asset
  const authority: ToolAuthority = Object.freeze({
    layer: Object.freeze({ kind: 'official' as const }),
    asset: entry.asset,
    holding: entry.holding,
    publication: entry.publication,
  })
  const admitted: DurableEvidence = Object.freeze({
    owner: adoption.owner,
    record: `${TOOL_RELEASE_FILE}#${entry.asset.name}/asset`,
    revision: adoption.revision,
    digest: adoption.digest,
  })
  return Object.freeze({ authority, version: adoption.revision, admitted })
}

/** The tool the tenant of the session holds in force under a name, loaded; a text says why it cannot be planned; undefined: it holds none. */
async function heldDefinitionOf<P>(
  ctx: Context,
  access: SessionAccess<P>,
  capability: string,
  turn: Turn | null,
): Promise<AdoptionDefinition | string | undefined> {
  const held = await currentHeldTool(ctx, access, capability, turn)
  if (held.kind === 'unavailable') return held.diagnostic
  if (held.kind === 'unfit') return held.reason
  if (held.kind === 'none') return undefined
  const { authority } = held
  return Object.freeze({
    authority,
    version: authority.asset.adoption.digest,
    admitted: authority.holding,
  })
}

function current<T>(ctx: Context, key: string, kind: abstract new (...args: never[]) => T) {
  const service: unknown = ctx.get(key, false)
  return service instanceof kind ? service : undefined
}

/** Says why a resident a definition names is left out of the session: it is not held, or cannot be read now. */
export type ResidentReport = (reason: string) => void

export type KeptResidents = Pick<WorkSnapshot, 'residents' | 'segments' | 'residentKeys'>

const NOTHING_KEPT: KeptResidents = Object.freeze({ residents: [], segments: [], residentKeys: [] })

const namesOf = (references: readonly ResidentReference[], category: string) =>
  references.filter(reference => reference.category === category).map(({ name }) => name)

const sparesOf = (references: readonly ResidentReference[]): ReadonlySet<string> =>
  new Set(
    namesOf(
      references.filter(({ spare }) => spare === true),
      TOOL_CATEGORY,
    ),
  )

/** The authority a recorded version loads under: the release entry when it is that very version, or the tenant's holding of it. */
function authorityOf(release: Trusted, key: ToolBindingKey): ToolAuthority | undefined {
  const named =
    key.layer.kind === 'official'
      ? releaseDefinitionOf(release, key.asset.name)?.authority
      : key.layer.kind === 'tenant' && key.asset.adoption.owner === HELD_TOOL_OWNER
        ? heldToolAuthority(
            key.layer.tenant,
            key.asset.name,
            candidateOfRevision(key.asset.adoption.revision, key.asset.adoption.digest),
          )
        : undefined
  return named !== undefined && sameBindingKey({ layer: named.layer, asset: named.asset }, key)
    ? named
    : undefined
}

type RecordedTool = Readonly<{ capability: string; key: string; shape: ResidentTool['shape'] }>

/** The tools a session keeps by its registry keys, as the planner judges them again; source entries have no key. */
function recordedTools(kept: KeptResidents): readonly RecordedTool[] {
  const keys = new Map((kept.residentKeys ?? []).map(pair => [pair.capability, pair.key]))
  return kept.residents.flatMap(resident => {
    const key = keys.get(resident.capability)
    return resident.definition !== undefined || key === undefined
      ? []
      : [{ capability: resident.capability, key, shape: resident.shape }]
  })
}

type LeftOut = (capability: string, why: string) => boolean

type Sorted = Readonly<{ definitions: Map<string, AdoptionDefinition>; claimed: string[] }>

const unclaimed = (capability: string) =>
  `the resident tool ${capability} is not a tool of the trusted release, nor one this tenant holds in force, nor under the prefix of a source of tool entries`

export async function residentToolsProblem(
  ctx: Context,
  tenant: TenantId,
  capabilities: readonly string[],
): Promise<string | undefined> {
  const release = releaseOf(ctx)
  if (release.kind !== 'trusted') return undefined
  const asker = { tenant } as SessionAccess<unknown>
  const sources = sourcedEntriesOf(ctx)
  for (const capability of capabilities) {
    if (releaseDefinitionOf(release, capability) !== undefined) continue
    if ((await heldDefinitionOf(ctx, asker, capability, null)) !== undefined) continue
    if (!sources.owns(asker, capability)) return unclaimed(capability)
  }
  return undefined
}

/** Each one as it stands now, so a newer version can win; a kept one not to be read now is judged without it. A name neither source has goes to the source of tool entries that claims it. A name no source has is not a wait: the definition asks for what is not here, and the answer says which. */
async function definitionsOf<P>(
  ctx: Context,
  release: Trusted,
  access: SessionAccess<P>,
  turn: Turn | null,
  capabilities: readonly string[],
  recorded: readonly RecordedTool[],
  leftOut: LeftOut,
): Promise<Outcome<Sorted, SessionFailure>> {
  const load = async (capability: string) =>
    releaseDefinitionOf(release, capability) ?? heldDefinitionOf(ctx, access, capability, turn)
  const sources = sourcedEntriesOf(ctx)
  const sorted: Sorted = { definitions: new Map(), claimed: [] }
  for (const capability of capabilities) {
    const definition = await load(capability)
    if (typeof definition === 'string') {
      if (leftOut(capability, definition)) continue
      return unavailable(definition)
    }
    if (definition !== undefined) sorted.definitions.set(capability, definition)
    else if (sources.owns(access, capability)) sorted.claimed.push(capability)
    else if (!leftOut(capability, unclaimed(capability)))
      return fail({ kind: 'invalid', field: 'definition', reason: unclaimed(capability) })
  }
  for (const { capability } of recorded) {
    const definition = await load(capability)
    if (typeof definition === 'object') sorted.definitions.set(capability, definition)
  }
  return succeed(sorted)
}

type PlannedTools = Outcome<
  PlannedResidents & Readonly<{ claimed: readonly string[] }>,
  SessionFailure
>

async function plannedTools<P>(
  ctx: Context,
  named: readonly string[],
  access: SessionAccess<P> | undefined,
  turn: Turn | null,
  leftOut: LeftOut,
  recorded: readonly RecordedTool[] = [],
): Promise<PlannedTools> {
  if (named.length === 0 && recorded.length === 0) return succeed({ ...NO_RESIDENTS, claimed: [] })
  if (access === undefined) return unavailable('the create carries no access to plan them with')
  const release = releaseOf(ctx)
  if (release.kind !== 'trusted') return unavailable(`tool release: ${release.diagnostic}`)
  const sorted = await definitionsOf(ctx, release, access, turn, named, recorded, leftOut)
  if ('failure' in sorted) return sorted
  const { definitions, claimed } = sorted.ok
  const capabilities = named.filter(name => definitions.has(name))
  if (capabilities.length === 0 && recorded.length === 0)
    return succeed({ ...NO_RESIDENTS, claimed })
  if (current(ctx, toolBindingsKey, ToolBindingsService) === undefined)
    return unavailable('the tool binding registry (toolBindings) is absent')
  const without: string[] = []
  const planner = createAdoptionPlanner<P>({
    readBindings: () => current(ctx, toolBindingsKey, ToolBindingsService) as never,
    readGenerations: () => current(ctx, toolGenerationsKey, ToolGenerationsService) as never,
    definitionFor: capability => definitions.get(capability),
    authorityOf: key => authorityOf(release, key),
    goesWithout(capability) {
      const goes = leftOut(capability, 'it is of the release and cannot be loaded now')
      if (goes) without.push(capability)
      return goes
    },
  })
  const planned = await planner.plan(access, { recorded, capabilities })
  const all = [...recorded.map(item => item.capability), ...capabilities]
  if ('failure' in planned)
    return unavailable(
      `${all.join(', ')} could not be planned: each needs exactly one live contribution ` +
        'readable to this tenant, or a first load that the tool generations coordinator admits',
    )
  const { material, verdict } = planned.ok
  if (verdict !== null) return succeed({ ...material, verdict, claimed })
  const covered = new Set(material.keys.map(pair => pair.capability))
  const missing = all.filter(each => !covered.has(each) && !without.includes(each))
  if (missing.length > 0 || material.residents.length !== capabilities.length - without.length)
    return unavailable(`the plan left out ${missing.join(', ') || 'a first definition'}`)
  return succeed({ ...material, claimed })
}

export const SKILLS_SEGMENT = 'skills'
const SKILL_CATEGORY = skillBodyContract().category

const lineDigest = (line: string) => `sha256:${createHash('sha256').update(line).digest('hex')}`

async function skillsSegment<P>(
  ctx: Context,
  names: readonly string[],
  access: SessionAccess<P> | undefined,
  kept: ResidentSegment | undefined,
  report: ResidentReport,
): Promise<ResidentSegment | undefined> {
  const had = new Set((kept?.sources ?? []).map(source => source.name))
  const wanted = names.filter(name => !had.has(name))
  if (wanted.length === 0) return undefined
  const skills = current(ctx, sessionSkillsKey, SessionSkillsService)
  if (skills === undefined || access === undefined) {
    report(`resident skills ${wanted.join(', ')}: the Skill catalog cannot be read now`)
    return undefined
  }
  const ids = wanted.flatMap(name => {
    const id = capabilityId(SKILL_CATEGORY, name)
    return id.ok ? [id.id] : []
  })
  const read = await skills.summaries(access.tenant, ids)
  if (!('ok' in read)) {
    report(`resident skills ${wanted.join(', ')}: the Skill catalog cannot be read now`)
    return undefined
  }
  const byName = new Map(read.ok.map(entry => [String(entry.name), entry]))
  const entries = wanted.flatMap(name => {
    const entry = byName.get(name)
    if (entry === undefined) report(`resident skill ${name}: this tenant does not hold it`)
    return entry === undefined ? [] : [entry]
  })
  if (entries.length === 0) return undefined
  const lines = entries.map(residentSkillLine)
  return {
    key: SKILLS_SEGMENT,
    text: kept === undefined ? residentSkillsText(entries) : [kept.text, ...lines].join('\n'),
    sources: [
      ...(kept?.sources ?? []),
      ...entries.map((entry, at) => ({
        category: SKILL_CATEGORY,
        name: String(entry.name),
        digest: lineDigest(lines[at] ?? ''),
      })),
    ],
  }
}

const ENDPOINT_CATEGORY = mcpEndpointGates.category

function sourcedResident(
  entry: ToolSourceEntry,
  tenant: TenantId,
  record: string,
): ResidentTool | string {
  const { definition } = entry
  const key = {
    layer: { kind: 'tenant' as const, tenant },
    asset: { name: definition.name, adoption: definition.adoption },
  }
  const facts = residentToolFacts(key, shapeOf(definition))
  if ('failure' in facts) return `its definition makes no resident shape (${facts.failure.field})`
  return {
    capability: definition.name,
    version: definition.adoption.digest,
    shape: facts.ok.shape,
    admitted: {
      owner: definition.adoption.owner,
      record,
      revision: definition.adoption.revision,
      digest: definition.adoption.digest,
    },
    definition: { kind: 'string', value: JSON.stringify(definition) },
  }
}

async function plannedEndpoints<P>(
  ctx: Context,
  names: readonly string[],
  access: SessionAccess<P> | undefined,
  kept: ReadonlySet<string>,
  report: ResidentReport,
): Promise<readonly ResidentTool[]> {
  const endpoints = current(ctx, residentEndpointsKey, ResidentEndpointsService)
  const out: ResidentTool[] = []
  for (const name of names) {
    const tool = `${MCP_SOURCE_PREFIX}${name}`
    if (kept.has(tool)) continue
    const said = (why: string) => report(`resident mcp endpoint ${name}: ${why}`)
    if (endpoints === undefined || access === undefined) {
      said('the MCP endpoints cannot be read now')
      continue
    }
    const found = await endpoints.named(access as SessionAccess<unknown>, tool)
    if (found.kind === 'absent') said('this tenant does not hold it')
    else if (found.kind === 'unreadable') said(`it cannot be read now (${found.reason})`)
    else if (found.kind === 'withheld') said(`it is withheld (${found.reason})`)
    else {
      const record = `${ENDPOINT_CATEGORY}/${found.entry.capability.name}`
      const resident = sourcedResident(found.entry, access.tenant, record)
      if (typeof resident === 'string') said(resident)
      else out.push(resident)
    }
  }
  return out
}

async function plannedEntries<P>(
  ctx: Context,
  names: readonly string[],
  worker: SessionAccess<P> | undefined,
  report: ResidentReport,
): Promise<readonly ResidentTool[]> {
  const out: ResidentTool[] = []
  for (const name of names) {
    const said = (why: string) => report(`resident tool ${name}: ${why}`)
    if (worker === undefined) {
      said('the session has no work principal to ask its source with yet; its first run adopts it')
      continue
    }
    const entry = await listedEntry(ctx, worker as SessionAccess<unknown>, name)
    const resident =
      typeof entry === 'string'
        ? entry
        : sourcedResident(
            entry,
            worker.tenant,
            `${entry.capability.category}/${entry.capability.name}`,
          )
    if (typeof resident === 'string') said(resident)
    else out.push(resident)
  }
  return out
}

/** What a session adopts as resident from the references of its definition, over what it already keeps. `worker`: the work principal of the session, where the adoption point has one. */
export async function plannedResidents<P>(
  ctx: Context,
  references: readonly ResidentReference[],
  access: SessionAccess<P> | undefined,
  report: ResidentReport,
  turn: Turn | null = null,
  kept: KeptResidents = NOTHING_KEPT,
  worker?: SessionAccess<P>,
): Promise<ResidentsAnswer> {
  const keptTools = new Set(kept.residents.map(resident => resident.capability))
  const spares = sparesOf(references)
  const planned = await plannedTools(
    ctx,
    namesOf(references, TOOL_CATEGORY).filter(name => !keptTools.has(name)),
    access,
    turn,
    (name, why) => {
      if (!spares.has(name)) return false
      report(`resident tool ${name}: ${why}`)
      return true
    },
    recordedTools(kept),
  )
  if ('failure' in planned) return planned
  const { claimed, ...tools } = planned.ok
  if (tools.verdict !== undefined) return succeed(tools)
  const [entries, endpoints, segment] = await Promise.all([
    plannedEntries(ctx, claimed, worker, report),
    plannedEndpoints(ctx, namesOf(references, ENDPOINT_CATEGORY), access, keptTools, report),
    skillsSegment(
      ctx,
      namesOf(references, SKILL_CATEGORY),
      access,
      kept.segments?.find(item => item.key === SKILLS_SEGMENT),
      report,
    ),
  ])
  const judged = new Set(tools.keys.map(pair => pair.capability))
  return succeed({
    residents: [...tools.residents, ...entries, ...endpoints],
    keys: [
      ...(kept.residentKeys ?? []).filter(pair => !judged.has(pair.capability)),
      ...tools.keys,
    ],
    ...(segment === undefined ? {} : { segments: [segment] }),
  })
}
