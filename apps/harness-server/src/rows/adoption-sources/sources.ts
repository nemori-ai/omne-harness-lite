import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import {
  SessionAdoptionSourceService,
  sessionKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { workspaceSourcesKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { drbKey, type DrbService } from '@omne-harness/drb-cordis-contract/cordis'
import {
  canonicalText,
  contentDigest,
  isMaster,
  modesAdoptionOf,
  type DefinitionLookup,
  type DefinitionMappingEntry,
  type DefinitionMappings,
  type DefinitionReading,
} from '../agent-adoptions/definition-mappings.ts'
import {
  INITIALIZATION_PROTOCOL,
  initializationCommandInput,
  type Adoption,
  type AdoptionEvidenceCommand,
  type AdoptionNote,
  type DurableEvidence,
  type GuardCommand,
  type InitialAdoption,
  type InitializationGuardFacts,
  type InitializationPlanItem,
  type InitializationRequirement,
  type ResidentAdoption,
  type RunAdoption,
  type RunAdoptionInput,
  type SessionAccess,
  type SessionAdoptionSource,
  type SessionCreation,
  type SessionFailure,
  type WorkSnapshot,
  type SessionId,
} from '@omne-harness/session-contract'
import {
  contextInitialization,
  type ContextPreparationRecord,
} from '../../assembly/session-context-initialization.ts'
import { prepareInitialContext, type PreparedBlock } from './initial-context.ts'
import { jsonOf } from './json.ts'
import { continues, inheritedResidents, type ForkedStart } from './forked.ts'
import { noticed } from './notice.ts'
import { recallInitialContext } from './recall-context.ts'
import {
  lastTurnIn,
  selectedNow,
  madeFrom,
  readAsMaintainer,
  type ReadSession,
  type Turn,
} from '../tenant-assets/turn.ts'
import { plannedResidents, type PlannedResidents, type ResidentReport } from './residents.ts'
import { TOOL_CATEGORY } from '../agent-adoptions/entry.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { namedChecksIn, refusalOf } from '../agent-adoptions/named-checks.ts'
import { inWorkspace } from '../tenant-assets/layers.ts'
import { noteMadeFrom } from '../agent-adoptions/lineage.ts'
import { adoptForStartedRun, adoptWorkspace, type RunSourcesPorts } from './run-sources.ts'

const OWNER = '@omne-harness/harness-server'

export const MAPPING_EVIDENCE_PROTOCOL = Object.freeze({
  owner: OWNER,
  name: 'definition-mapping-evidence',
  revision: '1',
  digest: 'harness-server:definition-mapping-evidence/1',
})

/** What a freeze, or a note that a run waits, is committed on: the answer the adoption point gave, as it was given. */
export const RUN_ADOPTION_EVIDENCE_PROTOCOL = Object.freeze({
  owner: OWNER,
  name: 'run-adoption-evidence',
  revision: '1',
  digest: 'harness-server:run-adoption-evidence/1',
})

export const MAPPING_LOOKUP_SCHEMA = Object.freeze({
  owner: OWNER,
  name: 'definition-mapping-lookup',
  revision: '1',
  digest: 'harness-server:definition-mapping-lookup/1',
})

export const MAPPING_ENTRY_SCHEMA = Object.freeze({
  owner: OWNER,
  name: 'definition-mapping-entry',
  revision: '2',
  digest: 'harness-server:definition-mapping-entry/2',
})

type Prepared = Awaited<ReturnType<SessionAdoptionSource['prepare']>>
type CreateCommand = Extract<AdoptionEvidenceCommand, { kind: 'create' }>

const same = (a: unknown, b: unknown): boolean => canonicalText(a) === canonicalText(b)

function invalid(field: string, reason: string): Prepared {
  return fail({ kind: 'invalid', field, reason })
}

function creationMismatch(
  entry: DefinitionMappingEntry,
  creation: SessionCreation,
): string | undefined {
  if (!same(creation.definition.candidate, entry.candidate)) return 'definition.candidate'
  if (!same(creation.execution, entry.execution)) return 'execution'
  if (!same(creation.entryContract, entry.entryContract)) return 'entryContract'
  const modes = creation.modes
  const expected =
    modes.kind === 'tenant-default'
      ? same(modes.source, modesAdoptionOf(entry))
      : same(modes.value.environment, entry.modes.environment)
  return expected ? undefined : 'modes'
}

function undeclaredByMapping(
  entry: DefinitionMappingEntry,
  command: CreateCommand,
  plannedContext: ReturnType<typeof contextInitialization> | undefined,
): Prepared | undefined {
  const creation = command.input.creation
  const initialization = creation.initialization
  if (
    initialization !== undefined &&
    (initialization.sources.length > 0 || initialization.results.length > 0) &&
    !same(
      initialization,
      (plannedContext ?? contextInitialization({ ...command.input, principal: undefined }))
        .initialization,
    )
  )
    return invalid(
      'initialization',
      'the initialization does not match the application context adoption',
    )
  const declared = creation.residentAdoption
  if (declared === undefined) return undefined
  const named = new Set(
    (entry.residentReferences ?? [])
      .filter(reference => reference.category === TOOL_CATEGORY)
      .map(reference => reference.name),
  )
  const capabilities = [...declared.residents, ...declared.keys].map(item => item.capability)
  if (capabilities.some(capability => !named.has(capability)))
    return invalid(
      'residentAdoption',
      'the deployment mapping does not adopt a resident tool that the creation declares',
    )
  return undefined
}

function materialOf(
  mappings: DefinitionMappings,
  command: AdoptionEvidenceCommand['kind'],
  entry: DefinitionMappingEntry,
): GuardCommand {
  return {
    owner: 'definition-mapping',
    participant: 'session-evidence',
    protocol: MAPPING_EVIDENCE_PROTOCOL,
    facts: jsonOf({
      version: 1,
      command,
      definition: entry.name,
      candidate: entry.candidate,
      table: mappings.identity,
      entry: contentDigest(entry),
    }),
  }
}

const entryEvidence = (entry: DefinitionMappingEntry): DurableEvidence => ({
  owner: OWNER,
  record: `definition-mapping/${entry.name}`,
  revision: '1',
  digest: contentDigest(entry),
})

const tableEvidence = (mappings: DefinitionMappings): DurableEvidence => ({
  owner: OWNER,
  record: 'definition-mappings',
  revision: '1',
  digest: mappings.identity,
})

function initialAdoptionOf(
  mappings: DefinitionMappings,
  entry: DefinitionMappingEntry,
  residents: ResidentAdoption,
  preparations: readonly ContextPreparationRecord[],
): InitialAdoption {
  return {
    definitionName: entry.name,
    candidate: entry.candidate,
    adopted: entry.candidate,
    source: entryEvidence(entry),
    boundary: tableEvidence(mappings),
    inputSnapshot: { schema: MAPPING_LOOKUP_SCHEMA, value: jsonOf({ definition: entry.name }) },
    capabilities: {
      schema: MAPPING_ENTRY_SCHEMA,
      value: jsonOf({
        ...entry,
        contextPreparations: preparations.map(canonicalText),
      }),
    },
    residentBindings: residents.keys,
    newResidents: residents.residents,
    ...(residents.segments === undefined ? {} : { newSegments: residents.segments }),
  }
}

function planOf(
  preparations: readonly ContextPreparationRecord[],
): readonly InitializationPlanItem[] {
  return preparations.map(({ source }) => ({
    kind: 'context-registration',
    owner: source.owner,
    item: source.item,
    protocol: source.protocol,
    originalInput: jsonOf(source.input),
  }))
}

const requirementsOf = (
  plan: readonly InitializationPlanItem[],
): readonly InitializationRequirement[] =>
  plan.map(({ owner, item, protocol }) => ({
    kind: 'context-registration',
    key: canonicalText([owner, item]),
    requirement: {
      owner: protocol.owner,
      record: protocol.name,
      revision: protocol.revision,
      digest: protocol.digest,
    },
    resolution: { kind: 'planned', owner, item },
  }))

function initializationGuardOf(
  mappings: DefinitionMappings,
  command: CreateCommand,
  entry: DefinitionMappingEntry,
  residents: ResidentAdoption,
  blocks: readonly PreparedBlock[],
): Prepared {
  const { creation } = command.input
  const tenant = tenantCodec.encode(command.input.tenant)
  if (!tenant.ok) return invalid('tenant', 'the tenant is not minted by its codec')
  const workspace = creation.workspace === null ? null : workspaceCodec.encode(creation.workspace)
  if (workspace !== null && !workspace.ok)
    return invalid('workspace', 'the workspace is not minted by its codec')
  const preparations = blocks.map(block => block.record)
  const plan = planOf(preparations)
  const facts: InitializationGuardFacts = {
    version: 1,
    command: 'create',
    binding: {
      tenant: tenant.value,
      session: command.input.session,
      operation: command.input.operation,
      createOperation: command.input.operation,
    },
    input: initializationCommandInput(command),
    initialAdoption: initialAdoptionOf(mappings, entry, residents, preparations),
    requirements: requirementsOf(plan),
    plan,
    results: blocks.map(block => block.outcome),
  }
  return initializationMaterial(facts)
}

function initializationMaterial(facts: InitializationGuardFacts): Prepared {
  return succeed([
    {
      owner: 'session-initialization',
      participant: 'session-evidence',
      protocol: INITIALIZATION_PROTOCOL,
      facts: jsonOf(facts),
    },
  ])
}

export type MadeFromRead = (
  tenant: TenantId,
  session: SessionId,
) => Promise<ReadSession | undefined>
type AdoptionPorts = RunSourcesPorts &
  Readonly<{
    leftOut: ResidentReport
    madeFrom: MadeFromRead
    unreadFork(session: string): void
    notCreated(failure: SessionFailure): void
  }>

function runSourcesOf(
  ctx: Context,
  leftOut: ResidentReport | undefined,
  madeFrom: MadeFromRead | undefined,
): AdoptionPorts {
  const coordinator = ctx.intercept(sessionKey, { caller: 'coordinator' })
  const logger = ctx.logger('adoption-sources')
  return {
    madeFrom: madeFrom ?? ((tenant, session) => readAsMaintainer(ctx, tenant, session)),
    unreadFork: session =>
      logger.warn(
        'the session %s was forked from cannot be read: its first run evaluates its definition',
        session,
      ),
    readWork: access => coordinator.get(sessionKey)?.work.readWork(access),
    caughtUp: async tenant =>
      (ctx.get(localityKey, false) as Locality | undefined)?.caughtUp(tenant),
    sources: () => ctx.get(workspaceSourcesKey),
    categories: () => ctx.get(assetCategoriesKey)?.view,
    drb: () => ctx.get(drbKey) as DrbService | undefined,
    report: reason =>
      logger.warn(
        'the run starts without its selected-resource layer, or a part of it: %s',
        reason,
      ),
    leftOut:
      leftOut ?? (reason => logger.warn('a resident is left out of the session: %s', reason)),
    notCreated: failure =>
      logger.warn('a session is not created (%s): %s', failure.kind, reasonOf(failure)),
  }
}

const reasonOf = (failure: SessionFailure): string =>
  'diagnostic' in failure
    ? failure.diagnostic
    : failure.kind === 'invalid'
      ? `${failure.field}: ${failure.reason}`
      : 'no reason is given'

type Mappings = DefinitionMappings & DefinitionReading

const unread = (diagnostic: string) => ({ kind: 'unavailable', owner: OWNER, diagnostic }) as const
const unreadable = (diagnostic: string) => fail(unread(diagnostic))

const waits = (failure: SessionFailure) =>
  failure.kind === 'invalid' ? unreadable(failure.reason) : fail(failure)

async function definitionEvidence<P>(
  runSources: RunSourcesPorts,
  mappings: Mappings,
  command: Extract<AdoptionEvidenceCommand, { kind: 'startRun' | 'reload' }>,
  access: SessionAccess<P> | undefined,
): Promise<Prepared> {
  if (command.kind === 'startRun' && command.input.note?.kind === 'waiting')
    return succeed([noteMaterial(command.input.note)])
  const tenant = tenantCodec.encode(command.input.tenant)
  if (tenant.ok) await runSources.caughtUp(tenant.value)
  const given = access as SessionAccess<unknown> | undefined
  const scope =
    command.kind === 'startRun' ? await adoptForStartedRun(runSources, command, given) : null
  const turn = given === undefined || scope === null ? {} : { turn: { access: given, ...scope } }
  const read = await mappings.adopted(
    { tenant: command.input.tenant, ...turn },
    command.input.candidate,
  )
  if (read.kind === 'unavailable') return unreadable(read.diagnostic)
  if (read.kind === 'absent') return invalid('candidate', read.reason)
  return succeed([materialOf(mappings, command.kind, read.entry)])
}

const noteMaterial = (note: AdoptionNote): GuardCommand => ({
  owner: 'run-adoption',
  participant: 'session-evidence',
  protocol: RUN_ADOPTION_EVIDENCE_PROTOCOL,
  facts: jsonOf({ version: 1, command: 'startRun', note }),
})

const sameKeys = (left: ResidentAdoption['keys'], right: ResidentAdoption['keys']) =>
  left.length === right.length &&
  left.every(pair =>
    right.some(other => other.capability === pair.capability && other.key === pair.key),
  )

/** What the residents of the definition come to now, judged over the ones the session keeps; nothing when nothing changed. A session that follows another keeps none yet: what it adopts first is told whole. */
async function judgedResidents<P>(
  ctx: Context,
  work: WorkSnapshot,
  entry: DefinitionMappingEntry,
  access: SessionAccess<P>,
  turn: Turn | null,
  report: ResidentReport,
): Promise<Outcome<PlannedResidents | undefined, SessionFailure>> {
  const planned = await plannedResidents(
    ctx,
    entry.residentReferences ?? [],
    access,
    report,
    turn,
    work.adoptsAnew === true ? undefined : work,
    access,
  )
  if ('failure' in planned) return planned
  const { residents, segments, keys, verdict } = planned.ok
  const unchanged =
    work.adoptsAnew !== true &&
    verdict === undefined &&
    residents.length === 0 &&
    segments === undefined &&
    sameKeys(keys, work.residentKeys ?? [])
  return succeed(unchanged ? undefined : planned.ok)
}

/** A version in force that cannot be used: the set the session stands at, while it still applies; else none. */
async function notAdopted(
  mappings: Mappings,
  asker: Parameters<Mappings['adopted']>[0],
  pinned: Adoption,
  read: Readonly<{ reason: string; held?: true }>,
): Promise<RunAdoption> {
  if (read.held === undefined) return { kind: 'none', reason: read.reason }
  const standing = await mappings.adopted(asker, pinned)
  if (standing.kind === 'found') return { kind: 'keep', reason: read.reason }
  const why = standing.kind === 'absent' ? standing.reason : standing.diagnostic
  return { kind: 'none', reason: `${read.reason}; the one the session stands at: ${why}` }
}

async function untold(
  mappings: Mappings,
  asker: Parameters<Mappings['adopted']>[0],
  work: WorkSnapshot,
  failure: SessionFailure,
): Promise<Outcome<RunAdoption, SessionFailure>> {
  if (work.adoptsAnew !== true) return waits(failure)
  const reason = `what ${work.definition.name} comes to cannot be told now: ${reasonOf(failure)}`
  const answer = await notAdopted(mappings, asker, work.definition.adopted, { reason, held: true })
  return answer.kind === 'keep' ? succeed(answer) : waits(failure)
}

const askerOf = (tenant: SessionAccess<unknown>['tenant'], turn: Turn | null) =>
  turn === null ? { tenant } : { tenant, turn }

type Named = Readonly<{ entry: DefinitionMappingEntry; turn: Turn | null }>

async function checked(
  ctx: Context,
  access: SessionAccess<unknown>,
  { entry, side }: Extract<DefinitionLookup, { kind: 'found' }>,
): Promise<Outcome<null | string, SessionFailure>> {
  const { name, references } = side.definition
  const carried = inWorkspace(entry.candidate.revision)
  const checks = await namedChecksIn(ctx)(access, { name, references, carried })
  if (checks.kind === 'unavailable') return unreadable(checks.diagnostic)
  return succeed(
    checks.kind === 'refused' ? `the definition ${name} is not used: ${refusalOf(checks)}` : null,
  )
}

async function startable<P>(
  ctx: Context,
  access: SessionAccess<P>,
  read: Extract<DefinitionLookup, { kind: 'found' }>,
  turn: Turn | null,
): Promise<Named | Outcome<RunAdoption, SessionFailure>> {
  const refused = await checked(ctx, access as SessionAccess<unknown>, read)
  if ('failure' in refused) return refused
  return refused.ok === null
    ? { entry: read.entry, turn }
    : succeed({ kind: 'none', reason: refused.ok })
}

/** The entry its name maps to now: one the deployment brings, or read from the workspace as this turn or reload sees it. */
async function namedEntry<P>(
  ctx: Context,
  runSources: AdoptionPorts,
  mappings: Mappings,
  access: SessionAccess<P>,
  work: WorkSnapshot,
  key: string | null,
): Promise<Named | Outcome<RunAdoption, SessionFailure>> {
  const { name, adopted: pinned } = work.definition
  const brought = await mappings.brought(access.tenant, name)
  if (brought?.kind === 'unavailable')
    return untold(mappings, askerOf(access.tenant, null), work, unread(brought.diagnostic))
  if (brought?.kind === 'found') return startable(ctx, access, brought, null)
  const given = access as SessionAccess<unknown>
  let turn: Turn | null = null
  if (key !== null && work.relation?.kind === 'child') {
    const failed = await adoptWorkspace(runSources, given, work, key)
    if (failed !== null) runSources.report(failed)
    turn = { access: given, key, selected: selectedNow(work) }
  }
  const asker = askerOf(access.tenant, turn)
  const read = await mappings.named(asker, name)
  if (read.kind === 'unavailable') return untold(mappings, asker, work, unread(read.diagnostic))
  if (read.kind === 'absent') return succeed(await notAdopted(mappings, asker, pinned, read))
  return startable(ctx, access, read, isMaster(read) ? null : turn)
}

async function forkedStart(
  runSources: AdoptionPorts,
  tenant: TenantId,
  work: WorkSnapshot,
): Promise<ForkedStart> {
  const { fork } = work.creation
  if (fork === undefined || work.run.kind !== 'none') return 'no'
  const source = await runSources.madeFrom(tenant, fork.source)
  if (source === undefined) {
    runSources.unreadFork(work.session)
    return 'unread'
  }
  return continues(source.work, work.definition.name) ? 'continues' : 'other'
}

/** What a run that starts now adopts: the version in force under the name of its definition. */
async function runAdoption<P>(
  ctx: Context,
  runSources: AdoptionPorts,
  mappings: Mappings,
  access: SessionAccess<P>,
  { work, run, point }: RunAdoptionInput,
): Promise<Outcome<RunAdoption, SessionFailure>> {
  noteMadeFrom(ctx, work.session, work.relation)
  const start = await forkedStart(runSources, access.tenant, work)
  if (start === 'continues') return succeed({ kind: 'adopt', candidate: work.definition.adopted })
  const found = await namedEntry(ctx, runSources, mappings, access, work, point ?? run)
  if (!('entry' in found)) return found
  const { entry, turn } = found
  const pinned = work.definition.adopted
  const unchanged = same(entry.candidate, pinned)
  const residents = await judgedResidents(ctx, work, entry, access, turn, runSources.leftOut)
  if ('failure' in residents) {
    const asker = askerOf(access.tenant, turn)
    if (unchanged) return untold(mappings, asker, work, residents.failure)
    const why = reasonOf(residents.failure)
    const reason = `the new version of ${work.definition.name} cannot be adopted: ${why}`
    return succeed(await notAdopted(mappings, asker, pinned, { reason, held: true }))
  }
  return succeed({
    kind: 'adopt',
    candidate: unchanged ? pinned : entry.candidate,
    ...(residents.ok === undefined
      ? {}
      : {
          residentAdoption:
            start === 'other' ? residents.ok : noticed([work.session, point ?? run], residents.ok),
        }),
  })
}

async function createdResidents<P>(
  ctx: Context,
  runSources: AdoptionPorts,
  made: Readonly<{
    creation: SessionCreation
    source: ReadSession | null
    entry: DefinitionMappingEntry
    turn: Turn | null
  }>,
  access: SessionAccess<P> | undefined,
) {
  const { creation, source, entry, turn } = made
  if (
    creation.fork !== undefined &&
    source !== null &&
    continues(source.work, creation.definition.name)
  )
    return succeed(inheritedResidents(source.work))
  return plannedResidents(ctx, entry.residentReferences ?? [], access, runSources.leftOut, turn)
}

async function createdMaterial<P>(
  ctx: Context,
  runSources: AdoptionPorts,
  mappings: Mappings,
  command: CreateCommand,
  access: SessionAccess<P> | undefined,
): Promise<Prepared> {
  const recalled = await recallInitialContext(ctx, command, access, MAPPING_ENTRY_SCHEMA)
  if ('failure' in recalled) return recalled
  if (recalled.ok !== undefined) return initializationMaterial(recalled.ok)
  const tenantRef = tenantCodec.encode(command.input.tenant)
  if (tenantRef.ok) await runSources.caughtUp(tenantRef.value)
  const { creation, tenant } = command.input
  // A session made from another is made as that one's turn saw things: its workspace is read too.
  const from = madeFrom(creation.relation)
  const source = from === null ? null : await runSources.madeFrom(tenant, from)
  if (source === undefined) return unreadable('the session this one is made from cannot be read')
  const turn = source === null ? null : lastTurnIn(source)
  const asker = askerOf(tenant, turn)
  const read = await mappings.named(asker, creation.definition.name)
  if (read.kind === 'unavailable') return unreadable(read.diagnostic)
  if (read.kind === 'absent')
    return invalid('definition', 'the definition name is not in the deployment mapping')
  const { entry } = read
  const who = (access ?? { principal: undefined, tenant }) as SessionAccess<unknown>
  const refused = await checked(ctx, who, read)
  if ('failure' in refused) return refused
  if (refused.ok !== null) return invalid('definition', refused.ok)
  const mismatch = creationMismatch(entry, creation)
  if (mismatch !== undefined)
    return invalid(mismatch, 'the creation does not match the mapping entry of its definition')
  const hasInitialization =
    creation.initialization !== undefined &&
    (creation.initialization.sources.length > 0 || creation.initialization.results.length > 0)
  const plannedContext = hasInitialization
    ? contextInitialization({ ...command.input, principal: access?.principal })
    : undefined
  const undeclared = undeclaredByMapping(entry, command, plannedContext)
  if (undeclared !== undefined) return undeclared
  const [residents, preparation] = await Promise.all([
    createdResidents(ctx, runSources, { creation, source, entry, turn }, access),
    prepareInitialContext(ctx, command, access, plannedContext),
  ])
  if ('failure' in residents) return residents
  if ('failure' in preparation) return preparation
  return initializationGuardOf(mappings, command, entry, residents.ok, preparation.ok)
}

async function prepareFrom<P>(
  ctx: Context,
  runSources: AdoptionPorts,
  mappings: Mappings,
  command: AdoptionEvidenceCommand,
  access: SessionAccess<P> | undefined,
): Promise<Prepared> {
  switch (command.kind) {
    case 'create': {
      const made = await createdMaterial(ctx, runSources, mappings, command, access)
      if ('failure' in made) runSources.notCreated(made.failure)
      return made
    }
    case 'startRun':
    case 'reload':
      return definitionEvidence(runSources, mappings, command, access)
    case 'freeze': {
      const { verdict } = command.input
      return succeed([
        {
          owner: 'resident-adoption',
          participant: 'session-evidence',
          protocol: RUN_ADOPTION_EVIDENCE_PROTOCOL,
          facts: jsonOf({
            version: 1,
            command: 'freeze',
            cause: verdict.cause,
            capability: verdict.capability,
            evidence: verdict.evidence,
          }),
        },
      ])
    }
    case 'completeInitialization':
    case 'change':
      return succeed([])
  }
}

export class AdoptionSourcesImpl extends SessionAdoptionSourceService {
  readonly mappings: Mappings

  readonly prepare: SessionAdoptionSource['prepare']
  readonly forRun: NonNullable<SessionAdoptionSource['forRun']>

  constructor(ctx: Context, mappings: Mappings, leftOut?: ResidentReport, madeFrom?: MadeFromRead) {
    super(ctx)
    this.mappings = mappings
    const runSources = runSourcesOf(ctx, leftOut, madeFrom)
    this.prepare = (command, access) => prepareFrom(ctx, runSources, mappings, command, access)
    this.forRun = (access, input) => runAdoption(ctx, runSources, mappings, access, input)
  }
}
