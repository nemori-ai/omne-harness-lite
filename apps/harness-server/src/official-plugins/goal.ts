import { goalPlugin, type AgentNow, type GoalHost } from '@omne-harness/goal-plugin/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { selectedResource } from '@omne-harness/session-contract'
import {
  storageKey,
  storageSyncKey,
  tenantDomainLookupKey,
  tenantDomainsKey,
} from '@omne-harness/sql-contract/cordis'
import { contextInitialization } from '../assembly/session-context-initialization.ts'
import { hitlEntryRef } from '../entry/hitl-entry-principals.ts'
import { officialPrincipalsKey } from '../entry/official-principals.ts'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../entry/tenant-domain-scanner.ts'
import { localityKey } from '../locality/index.ts'
import { outboundGateOf } from '../outbound-gate.ts'
import {
  definitionMappingsKey,
  mappedDefinitionFor,
} from '../rows/agent-adoptions/definition-mappings.ts'
import { tenantIndependentSettingsKey } from '../rows/governance/independent-settings-service.ts'
import { memberActingOfCall } from '../rows/server-entry/identity.ts'
import { checkedPlace } from '../rows/session-access/place.ts'
import { closedByLists } from '../rows/session-ad03/closed-commands.ts'
import { sessionWorkingDirectoryKey } from '../rows/session-ad03/working-directory.ts'
import { defaultModesOf } from '../rows/session-conditions/index.ts'
import { SYSTEM_EXTENSIONS_KEY } from '../rows/system-extensions/index.ts'
import { toolHitlHolder } from '../rows/tool-hitl/holder.ts'
import { sessionCopiesKey } from '../rows/workspace-copies/service.ts'
import { describeReminder } from '../rows/workspace-copies/written.ts'
import { monotonicClock } from '../shutdown.ts'
import { pluginHost } from './host.ts'

const NAME = 'goal'

const shared = pluginHost(NAME)

/** What goals ask of the application, answered by what the rows of the release provide. */
export const goalHost: GoalHost = {
  ...shared,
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
  actForMember: ctx => memberActingOfCall(ctx),

  async settingBasis(ctx, tenant, definition) {
    const settings = ctx.get(tenantIndependentSettingsKey, false)
    return settings?.read(tenant, settings.bindingOf(tenant, definition).request)
  },
  clock: ctx => ({ ...shared.clock(ctx), elapsed: () => monotonicClock.now() }),
  beforeOutbound: ctx => outboundGateOf(ctx),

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
  closedBy: (ctx, access, residents, needs) => closedByLists(ctx, access, residents, needs),
}

export const goal = goalPlugin(goalHost)
