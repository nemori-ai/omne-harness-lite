import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import type {
  AgentDefinitionRead,
  AgentDefinitions,
  AgentPrincipals,
  SessionLoops,
} from '@omne-harness/agent-access'
import { createAgentAccessPlugin } from '@omne-harness/agent-access/cordis'
import {
  agentAdoptionsKey,
  agentInstancesKey,
  agentLoopDefinitionsKey,
  agentLoopGraphsKey,
  agentLoopJournalKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { defineRow } from '../../row.ts'
import {
  contentDigest,
  definitionMappingsKey,
  type DefinitionLookup,
  type DefinitionReading,
} from '../agent-adoptions/definition-mappings.ts'
import {
  agentDefinitionCatalogKey,
  type AgentDefinitionCatalog,
  type DefinitionReferences,
} from '../agent-adoptions/definition-catalog.ts'
import { residentToolsProblem } from '../adoption-sources/residents.ts'
import { HELD_DEFINITION_OWNER } from '../agent-adoptions/held-definitions.ts'
import { namedChecksIn, refusalOf, type Naming } from '../agent-adoptions/named-checks.ts'
import { residentReferencesOf, TOOL_CATEGORY } from '../agent-adoptions/entry.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { attendanceOf, listedWorkOf } from '../../entry/listed-work.ts'
import { jsonOf, standingKept } from './loop-shapes.ts'
import { createSessionLoops, type LoopsPorts } from './loops.ts'

function principalsOf(ctx: Context): AgentPrincipals {
  const actForMember = memberActingOfCall(ctx)
  return {
    async actingFor(login, tenant) {
      const issued = await actForMember(login, tenant)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
  }
}

/** What a tenant sees under a name: the source, the adoption, the definition, the runtime without resident references, and one digest of the three. */
function readOf(lookup: DefinitionLookup): AgentDefinitionRead {
  if (lookup.kind !== 'found') return { kind: lookup.kind }
  const { entry, side } = lookup
  const { owner, name, revision, digest } = entry.candidate
  const adoption = { owner, name, revision, digest }
  const runtime = {
    execution: entry.execution,
    entryContract: entry.entryContract,
    modes: entry.modes,
    ...(entry.initialModelSelection === undefined
      ? {}
      : { initialModelSelection: entry.initialModelSelection }),
  }
  return {
    kind: 'found',
    definition: {
      source: owner === HELD_DEFINITION_OWNER ? 'held' : 'official',
      adoption,
      definition: jsonOf(side.definition),
      runtime: {
        execution: runtime.execution,
        entryContract: runtime.entryContract,
        modes: jsonOf(runtime.modes),
        extensions: [],
        ...(runtime.initialModelSelection === undefined
          ? {}
          : { initialModelSelection: jsonOf(runtime.initialModelSelection) }),
      },
      digest: contentDigest({ adoption, definition: side.definition, runtime }),
    },
  }
}

/** The definitions port over the reading of the definition table and the catalog, for the tenant the plugin hands it.
 * The list is asked without a turn, as the read by name is: neither reads the workspace layer. */
export function agentDefinitionsOf(
  reading: Pick<DefinitionReading, 'named'>,
  catalog: () => Pick<AgentDefinitionCatalog, 'visibleTo' | 'unusableTo'> | undefined,
  unstartable: (tenant: TenantId) => Promise<ReadonlyMap<string, string>> = async () => new Map(),
): AgentDefinitions {
  return {
    named: async (tenant, name) => readOf(await reading.named({ tenant }, name)),
    async visible(tenant) {
      const definitions = await catalog()?.visibleTo(tenant)
      const unusable = await catalog()?.unusableTo(tenant)
      if (definitions === undefined || unusable === undefined) return { kind: 'unavailable' }
      const why = await unstartable(tenant)
      return {
        kind: 'listed',
        definitions: definitions
          .filter(({ name }) => !why.has(name))
          .map(({ name, type, summary }) => ({ name, type, summary })),
        unusable: [
          ...unusable.map(({ name, reason }) => ({ name, reason })),
          ...definitions.flatMap(({ name, type }) => {
            const reason = why.get(name)
            return reason === undefined ? [] : [{ name, reason, type }]
          }),
        ],
      }
    },
  }
}

async function checksProblem(
  ctx: Context,
  tenant: TenantId,
  naming: Pick<Naming, 'name' | 'references'>,
): Promise<string | undefined> {
  const access = { principal: undefined as unknown, tenant }
  const checks = await namedChecksIn(ctx)(access, { ...naming, carried: false })
  return checks.kind === 'refused' ? refusalOf(checks) : undefined
}

/** Those of these definitions that no session can be made with now, each with why: a resident tool nothing claims, a check it names and cannot have. */
export async function unstartableAmong(
  ctx: Context,
  tenant: TenantId,
  definitions: readonly DefinitionReferences[],
): Promise<ReadonlyMap<string, string>> {
  const why = new Map<string, string>()
  for (const { name, references } of definitions) {
    const tools = residentReferencesOf(references)
      .filter(({ category, spare }) => category === TOOL_CATEGORY && spare !== true)
      .map(({ name }) => name)
    const problem =
      (await residentToolsProblem(ctx, tenant, tools)) ??
      (await checksProblem(ctx, tenant, { name, references }))
    if (problem !== undefined) why.set(name, problem)
  }
  return why
}

const unstartableOf = async (ctx: Context, tenant: TenantId) =>
  unstartableAmong(
    ctx,
    tenant,
    (await ctx.get(agentDefinitionCatalogKey)?.definitionReferences(tenant)) ?? [],
  )

const STANDING_KINDS = ['run.terminal', 'history.annotated']
const STANDING_PAGE_BYTES = 262_144

type Held = Pick<LoopsPorts, 'readWork' | 'ended' | 'commits'>
const held = new WeakMap<Context, Held>()

// What the row keeps for one plugin scope: the reads of Session it makes for the login the plugin admitted, and one listener of its commits.
function heldOf(ctx: Context): Held {
  const kept = held.get(ctx)
  if (kept !== undefined) return kept
  const reader = ctx.intercept(sessionKey, { caller: 'reader' })
  const hearers = new Set<Readonly<{ key: string; heard: (kinds: readonly string[]) => void }>>()
  const keyOf = (tenant: Parameters<Held['commits']>[0], session: string) => {
    const text = tenantCodec.encode(tenant)
    return text.ok ? JSON.stringify([text.value, session]) : null
  }
  ctx.on('session-cordis-contract/committed', (tenant, session, _revision, _source, kinds) => {
    const key = keyOf(tenant, session)
    for (const hearer of hearers) if (hearer.key === key) hearer.heard(kinds)
  })
  const made: Held = {
    readWork: sessionWorkReaderOf(ctx),
    async ended({ principal, tenant, session }, run) {
      const history = reader.get(sessionKey)?.history
      const page = await history?.begin({
        principal,
        tenant,
        session: session as SessionId,
        kinds: STANDING_KINDS,
        from: null,
        direction: 'backward',
        pageBytes: STANDING_PAGE_BYTES,
      })
      return page === undefined || !('ok' in page) ? null : standingKept(page.ok.entries, run)
    },
    commits(tenant, session, heard) {
      const key = keyOf(tenant, session)
      if (key === null) return () => undefined
      const hearer = { key, heard }
      hearers.add(hearer)
      return () => hearers.delete(hearer)
    },
  }
  held.set(ctx, made)
  return made
}

/** The loops port over what the tree gives now; undefined while a port of Agent it reads through is away. */
function sessionLoopsOf(ctx: Context): SessionLoops | undefined {
  const journal = ctx.get(agentLoopJournalKey)
  const definitions = ctx.get(agentLoopDefinitionsKey)
  const graphs = ctx.get(agentLoopGraphsKey)
  const adoptions = ctx.get(agentAdoptionsKey)
  const instances = ctx.get(agentInstancesKey)
  if (journal === undefined || definitions === undefined || graphs === undefined) return undefined
  if (adoptions === undefined || instances === undefined) return undefined
  return createSessionLoops({
    ...heldOf(ctx),
    loops: { journal, definitions, graphs },
    adoptions,
    instances,
    async loopAttendance(at, standing) {
      const session = at.session as SessionId
      const read = await attendanceOf(listedWorkOf(ctx), { ...at, session }, standing)
      return 'failure' in read ? 'unavailable' : read.ok
    },
  })
}

const plugin = createAgentAccessPlugin({
  principals: principalsOf,
  definitions: ctx => {
    const mappings = ctx.get(definitionMappingsKey)
    return mappings === undefined
      ? undefined
      : agentDefinitionsOf(
          mappings,
          () => ctx.get(agentDefinitionCatalogKey),
          tenant => unstartableOf(ctx, tenant),
        )
  },
  loops: sessionLoopsOf,
})

export const agentAccessRow = defineRow({
  row: 'agent-access',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [accessRegistryKey, principalIssuerKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: { ...plugin, inject: [accessRegistryKey, principalIssuerKey] },
})
