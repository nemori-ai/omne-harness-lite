import type { Context } from '@deepseek-ai/cordis'

import { goalPlugin, type AgentNow, type GoalHost } from '@omne-harness/goal-plugin/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import {
  selectedResource,
  type SessionId,
  type SessionOperationId,
} from '@omne-harness/session-contract'
import {
  sessionCallControlKey,
  sessionWorkPrincipalsKey,
} from '@omne-harness/session-cordis-contract/cordis'
import {
  combinationManifest,
  manifestDigest,
  type TenantDomainLookup,
  type TenantDomains,
} from '@omne-harness/sql-contract'
import {
  storageKey,
  storageSyncKey,
  tenantDomainLookupKey,
  tenantDomainsKey,
} from '@omne-harness/sql-contract/cordis'
import { canonicalDigest } from '@omne-harness/tool'
import { encodeToolInvocationRef } from '@omne-harness/tool-contract'
import { invocationSourceIdentities } from '@omne-harness/tool-host-local'
import { contextInitialization } from '../assembly/session-context-initialization.ts'
import { hitlEntryRef } from '../entry/hitl-entry-principals.ts'
import { officialPrincipalsKey } from '../entry/official-principals.ts'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../entry/tenant-domain-scanner.ts'
import { instantTextOf, runTimeOf } from '../entry/time.ts'
import { localityKey, type Locality } from '../locality/index.ts'
import { outboundGateOf } from '../outbound-gate.ts'
import {
  definitionMappingsKey,
  mappedDefinitionFor,
} from '../rows/agent-adoptions/definition-mappings.ts'
import { tenantIndependentSettingsKey } from '../rows/governance/independent-settings-service.ts'
import { tenantDomainRegistrationKey } from '../rows/governance/tenant-domain-registration-service.ts'
import { conversationOf } from '../rows/notification/conversation.ts'
import { sendAsSource } from '../rows/notification/source-send.ts'
import { memberActingOfCall } from '../rows/server-entry/identity.ts'
import { checkedPlace } from '../rows/session-access/place.ts'
import { closedByLists } from '../rows/session-ad03/closed-commands.ts'
import { sessionWorkingDirectoryKey } from '../rows/session-ad03/working-directory.ts'
import { defaultModesOf } from '../rows/session-conditions/index.ts'
import { workPortOf } from '../rows/session-provider/work-port.ts'
import { productionStorageCatalog } from '../rows/storage/production-catalog.ts'
import { createDomainBindings, type Combination } from '../rows/storage/tenant-bindings.ts'
import { SYSTEM_EXTENSIONS_KEY } from '../rows/system-extensions/index.ts'
import { domainCallerOf } from '../rows/tool-bindings/domain-caller.ts'
import { holdLiveCall } from '../rows/tool-bindings/live-calls.ts'
import { toolHitlHolder } from '../rows/tool-hitl/holder.ts'
import { whoAsks } from '../rows/tool-runtime/who-asks.ts'
import { sessionCopiesKey } from '../rows/workspace-copies/service.ts'
import { describeReminder } from '../rows/workspace-copies/written.ts'
import { monotonicClock } from '../shutdown.ts'

const NAME = 'goal'

async function combinationOf(participants: readonly string[]): Promise<Combination> {
  const catalog = await productionStorageCatalog()
  const manifest = combinationManifest({ catalog, participants: [...participants] })
  if (manifest.kind !== 'manifest') throw new Error(`the ${NAME} combination is not registrable`)
  const digest = manifestDigest(manifest.manifest)
  return { combinationVersion: `harness-${NAME}/${digest.slice(0, 16)}`, manifestDigest: digest }
}

const localityOf = (ctx: Context) => ctx.get(localityKey) as Locality

/** What goals ask of the application, answered by what the rows of the release provide. */
export const goalHost: GoalHost = {
  needs: [
    localityKey,
    storageKey,
    storageSyncKey,
    tenantDomainLookupKey,
    tenantDomainsKey,
    TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
    definitionMappingsKey,
    principalIssuerKey,
    officialPrincipalsKey,
    SYSTEM_EXTENSIONS_KEY,
  ],
  whoAsks: (ctx, subject, tenant) => whoAsks(ctx.get(principalVerifierKey, false), subject, tenant),
  system: ctx => ctx.get(officialPrincipalsKey)?.of(NAME),
  workPrincipals: ctx => ctx.get(sessionWorkPrincipalsKey, false),
  actForMember: ctx => memberActingOfCall(ctx),

  storage(ctx, { participants, report }) {
    const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown>
    const scanner: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
    return createDomainBindings<string>(
      {
        storage: ctx.storage,
        lookup: ctx.get(tenantDomainLookupKey) as TenantDomainLookup,
        registration: () => ctx.get(tenantDomainRegistrationKey, false),
        combination: () => combinationOf(participants),
        listing: () => directory.enumerate({ principal: scanner }),
        report,
      },
      [...participants],
      text => text,
    )
  },
  async settingBasis(ctx, tenant, definition) {
    const settings = ctx.get(tenantIndependentSettingsKey, false)
    return settings?.read(tenant, settings.bindingOf(tenant, definition).request)
  },
  tenantJob(ctx, name, run) {
    const locality = localityOf(ctx)
    const job = locality.job(name, tenant => run(tenant))
    ctx.effect(() => () => job.withdraw(), `${name}.tenant-job`)
    return job
  },
  elsewhere(ctx, name, told) {
    ctx.effect(() => {
      const signal = localityOf(ctx).signal(name)
      const unsub = signal.subscribe(told)
      return () => {
        unsub()
        signal.withdraw()
      }
    }, name)
  },
  clock: ctx => ({
    now: () => instantTextOf(ctx, NAME),
    timers: runTimeOf(ctx),
    elapsed: () => monotonicClock.now(),
    wait: ms => new Promise(resolve => void setTimeout(resolve, ms).unref()),
  }),
  beforeOutbound: ctx => outboundGateOf(ctx),

  work: (ctx, principal) => workPortOf(ctx, principal),
  async agentNow(ctx, tenant, name): Promise<AgentNow | undefined> {
    const mappings = ctx.get(definitionMappingsKey, false)
    if (mappings === undefined) return undefined
    const mapped = await mappedDefinitionFor(mappings, { tenant }, name)
    if (mapped === undefined || mapped === 'unavailable') return undefined
    const { tenantDefaults: _defaults, ...rest } = mapped
    return { mapped: rest, modes: mappings.modesFor(name)?.modes }
  },
  async drivesByDefault(ctx, asked) {
    const mappings = ctx.get(definitionMappingsKey, false)
    if (mappings === undefined) return undefined
    const read = await defaultModesOf(mappings)(asked)
    return 'failure' in read ? undefined : read.ok.modes.collaboration === 'auto-drive'
  },
  initialization: input => contextInitialization(input).initialization,
  checkedPlace: (ctx, asking, place, work) => checkedPlace(ctx, asking, place, work),
  async directoryOf(ctx, { principal, tenant }, work) {
    const directories = ctx.get(sessionWorkingDirectoryKey, false)
    const held = await directories?.inForce({ principal, tenant, snapshot: work })
    if (held === undefined || 'unavailable' in held) return { kind: 'unavailable' }
    const selected = selectedResource(work)
    const nowhere =
      held.state === 'unusable' || (selected.kind === 'none' && selected.why === 'emptied')
    return { kind: 'read', value: nowhere ? null : (held.directory ?? null) }
  },

  describeReminder,
  sinceTheLast: ctx => async at => {
    const copies = ctx.get(sessionCopiesKey, false)
    return copies == null ? { kind: 'read', value: [] } : copies.happened(at)
  },

  async decidedCards(ctx, access) {
    const decided = toolHitlHolder(ctx).decidedCards
    const cards = await decided?.(access as Parameters<typeof decided>[0])
    return cards === undefined || 'failure' in cards ? undefined : cards.ok
  },
  deciderOf: tenant => hitlEntryRef(tenant),
  referenceOf({ tenant, call, request }) {
    const { admission } = invocationSourceIdentities(tenant, request.consumer)
    const reference = encodeToolInvocationRef({ tenant, call, admission })
    return 'failure' in reference ? undefined : reference.ok
  },
  async stopCall(ctx, { tenant, session, reference }) {
    const answer = await ctx.get(sessionCallControlKey, false)?.control({
      tenant,
      session: session as SessionId,
      control: `goal/close/${canonicalDigest(reference)}` as SessionOperationId,
      producer: { kind: 'tool', call: reference },
      intent: 'stop',
    })
    return answer === undefined || 'failure' in answer ? 'unknown' : 'closed'
  },
  closedBy: (ctx, access, residents, needs) => closedByLists(ctx, access, residents, needs),
  async callerOf(ctx, { principal, tenant }) {
    const who = await domainCallerOf(ctx.get(principalVerifierKey, false), principal, tenant)
    return who === undefined ? undefined : { tenant: who.tenantId, session: who.session }
  },
  holdCall: (ctx: Context, call, scope) => holdLiveCall(ctx, call, scope),

  extend(ctx, name, { members, invoke }) {
    ctx[SYSTEM_EXTENSIONS_KEY].contribute({ name, members, invoke })
  },
  conversationOf: (ctx, tenant, session) => conversationOf(ctx)(tenant, session),
  tell: (sending, event) => sendAsSource(sending, event),
}

export const goal = goalPlugin(goalHost)
