import type { Context, Fiber, Plugin } from '@deepseek-ai/cordis'
import { independentSettingsPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { observeToolLedgerCommit } from '@omne-harness/tool'
import { telemetryKey } from '@omne-harness/telemetry-cordis-contract/cordis'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { processInstance } from '../telemetry/instance.ts'
import { createToolLifecycleTelemetry } from './telemetry.ts'
import { executionEnvironmentKey } from '@omne-harness/execution-environment-cordis-contract/cordis'
import type { SystemPrincipal } from '@omne-harness/identity'
import type { SqlStorage, TenantDomainLookup, TenantDomains } from '@omne-harness/sql-contract'
import {
  storageKey,
  slotDomainLookupKey,
  tenantDomainLookupKey,
  tenantDomainsKey,
} from '@omne-harness/sql-contract/cordis'

import {
  toolAccountsKey,
  toolClockKey,
  toolCommandsKey,
  toolEnvironmentsKey,
  toolInstanceHostKey,
  toolInstancesKey,
  toolPublicationAuthorityKey,
  toolReadsKey,
  toolRuntimeKey,
  toolStartAuthorityKey,
  toolStartFenceKey,
} from '@omne-harness/tool-cordis-contract/cordis'
import { unitsOf } from '@omne-harness/sqlite-provider/cordis'
import { createSqlToolBodyStore, createSqlToolLedgerStore } from '@omne-harness/tool-storage-sql'
import {
  closeEnvironmentSchemaProvider,
  createEnvironmentSchemaProvider,
} from '../../entry/schema-domain.ts'
import { defineRow, type RowHandle } from '../../row.ts'
import { monotonicClock } from '../../shutdown.ts'
import { commandPlacesSettings } from '../execution-sandbox/command-places.ts'
import { followSandboxStanding } from '../execution-sandbox/standing.ts'
import { createReleaseBodySchemas } from '../../entry/tool-body-schemas.ts'
import {
  SLOT_DOMAIN_PARTICIPANTS,
  TENANT_DOMAIN_PARTICIPANTS,
  compositeManifestDigest,
} from '../session-storage/composite.ts'
import { storageCatalog } from '../storage/catalog.ts'
import { mountToolHitl } from '../tool-hitl/mount.ts'
import { interfaceInspectionsKey } from '@omne-harness/interface-access/cordis'
import { answerInspections } from '../interface-access/meeting.ts'
import { ensureToolRuntimeBundle, type ToolLostContact } from './bundle.ts'
import { declareDecisionRoutes } from './decision-routes.ts'
import { toolRuntimeConfigSchema, type ToolRuntimeConfig } from './config.ts'
import { awaitBundle, toolRuntimeHolder } from './holder.ts'
import { answerToolSlotReads } from './slot-reads.ts'

const INTEGRATOR = { [executionEnvironmentKey]: { caller: 'integrator' as const } }

function mountSql(ctx: Context, config: ToolRuntimeConfig): void {
  const slotManifest = compositeManifestDigest(storageCatalog(), SLOT_DOMAIN_PARTICIPANTS)
  const tenantManifest = compositeManifestDigest(storageCatalog(), TENANT_DOMAIN_PARTICIPANTS)
  if (slotManifest.kind === 'invalid' || tenantManifest.kind === 'invalid')
    throw new Error(
      `tool-records: the session composite is not registrable: ${slotManifest.kind === 'invalid' ? slotManifest.diagnostic : tenantManifest.kind === 'invalid' ? tenantManifest.diagnostic : ''}`,
    )
  const storage = ctx.get(storageKey) as SqlStorage
  const domains = ctx.get(tenantDomainLookupKey) as TenantDomainLookup
  const slotDomains = ctx.get(slotDomainLookupKey) as TenantDomainLookup
  const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown>
  const scanner = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY) as SystemPrincipal
  const slotOptions = {
    storage,
    domains: slotDomains,
    combination: {
      combinationVersion: config.combinationVersion,
      manifestDigest: slotManifest.digest,
    },
  }
  const store = createSqlToolLedgerStore({
    ...slotOptions,
    tenants: () => directory.enumerate({ principal: scanner }),
  })
  const holder = toolRuntimeHolder(ctx)
  const { bodyPermitKey: permitKey, bodyClock: clock } = holder
  const sql = Object.freeze({
    store: {
      ...store,
      commit: observeToolLedgerCommit(
        store.commit,
        createToolLifecycleTelemetry(() => ctx.get(telemetryKey, false), processInstance),
      ),
    },
    bodies: {
      store: createSqlToolBodyStore({ ...slotOptions, permitKey, clock }),
      permitKey,
      clock,
    },
    peers: unitsOf(storage).peers,
  })
  holder.sql = sql
  const { peers } = sql
  ctx.effect(
    () =>
      answerInspections(peers, async (...asked) => {
        const inspections = ctx.get(interfaceInspectionsKey)
        return inspections === undefined ? { kind: 'client-absent' } : inspections.inspect(...asked)
      }),
    'tool-records.looks',
  )
  mountToolHitl(ctx, {
    storage,
    domains,
    combination: {
      combinationVersion: config.combinationVersion,
      manifestDigest: tenantManifest.digest,
    },
  })
  ctx.effect(
    () => () => {
      if (holder.sql === sql) holder.sql = null
    },
    'tool-records.sql',
  )
}

export type ToolRecordsRowInput = Readonly<{ lostContact?: ToolLostContact }>

const recordsPluginOf = (input: ToolRecordsRowInput): Plugin.Object => ({
  name: 'tool-records',
  inject: [
    storageKey,
    slotDomainLookupKey,
    tenantDomainLookupKey,
    tenantDomainsKey,
    TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
    telemetryKey,
    dynamisKey,
  ],
  Config: toolRuntimeConfigSchema,
  async apply(ctx: Context, value: unknown) {
    const config = toolRuntimeConfigSchema.parse(value)
    declareDecisionRoutes(ctx)
    mountSql(ctx, config)
    const holder = toolRuntimeHolder(ctx)
    const body = createReleaseBodySchemas()
    holder.bodySchemas = body.schemas
    ctx.effect(
      () => () => {
        if (holder.bodySchemas === body.schemas) holder.bodySchemas = null
        body.close()
      },
      'tool-records.body-schemas',
    )
    const bundle = ensureToolRuntimeBundle(ctx, config, input.lostContact)
    bundle.records.apply(ctx)
    answerToolSlotReads(ctx)
  },
})

export function createToolRecordsRow(input: ToolRecordsRowInput = {}) {
  return defineRow({
    row: 'tool-records',
    implementation: 'real',
    swap: 'rerun',
    manifest: {
      provides: [
        toolCommandsKey,
        toolReadsKey,
        toolStartAuthorityKey,
        toolStartFenceKey,
        toolAccountsKey,
      ],
      injects: [
        storageKey,
        slotDomainLookupKey,
        tenantDomainLookupKey,
        tenantDomainsKey,
        TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
        telemetryKey,
        dynamisKey,
      ],
      sameProviderGroup: 'tool-start',
    },
    lifecycle: { kind: 'none' },
    plugin: recordsPluginOf(input),
  })
}

export const toolRecordsRow = createToolRecordsRow()

export const toolRuntimeRow = defineRow({
  row: 'tool-runtime',
  implementation: 'real',
  swap: {
    way: 'restart',
    why: 'its forwarding and program runtimes are one per composition: a generation beside it would replace them',
  },
  manifest: {
    provides: [toolRuntimeKey],
    injects: [toolCommandsKey, toolReadsKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'tool-runtime',
    inject: [toolCommandsKey, toolReadsKey],
    async apply(ctx: Context) {
      const bundle = await awaitBundle(ctx)
      bundle.runtime.apply(ctx)
    },
  },
})

async function executorBody(ctx: Context): Promise<RowHandle> {
  const bundle = await awaitBundle(ctx)
  await bundle.instanceHost.apply(ctx)
  const child = ctx.plugin(bundle.executor)
  await child
  let places: Fiber | undefined
  followSandboxStanding(ctx, async standing => {
    await places?.dispose()
    places = ctx.plugin(
      independentSettingsPlugin('command-places-settings', commandPlacesSettings(standing)),
    )
  })
  let closing: Promise<void> | undefined
  let forwardingUnknown = 0
  return {
    stop: async deadline => {
      closing ??= (async () => {
        const forwarding = toolRuntimeHolder(ctx).toolsForwarding
        if (forwarding !== null) forwardingUnknown = (await forwarding.close()).unknown
        await bundle.close()
      })()
      const timer = monotonicClock.after(deadline - monotonicClock.now())
      const settled = await Promise.race([
        closing.then(
          () => 'settled' as const,
          () => 'failed' as const,
        ),
        timer.promise.then(() => 'deadline' as const),
      ])
      timer.cancel()
      switch (settled) {
        case 'settled':
          return forwardingUnknown === 0
            ? { kind: 'settled' }
            : {
                kind: 'incomplete',
                detail: `${forwardingUnknown} Tools forwarding associations remain unknown`,
              }
        case 'failed':
          return { kind: 'failed', detail: 'the tool runtime did not close cleanly' }
        case 'deadline':
          return { kind: 'incomplete', detail: 'the tool executor is still retiring' }
      }
    },
  }
}

export const toolExecutorRow = defineRow({
  row: 'tool-executor',
  implementation: 'real',
  swap: {
    way: 'restart',
    why: 'the Tool instance host is created once per composition and cannot be installed again',
  },
  manifest: {
    provides: [toolInstanceHostKey],
    injects: [toolCommandsKey, toolClockKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'business' },
  body: executorBody,
})

export const toolInstancesRow = defineRow({
  row: 'tool-instances',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [toolInstancesKey],
    injects: [toolPublicationAuthorityKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'tool-instances',
    inject: [toolPublicationAuthorityKey],
    async apply(ctx: Context) {
      const bundle = await awaitBundle(ctx)
      bundle.instances.apply(ctx)
    },
  },
})

const environmentsPlugin: Plugin.Object = {
  name: 'tool-environments',
  inject: INTEGRATOR,
  async apply(ctx: Context) {
    const bundle = await awaitBundle(ctx)
    const holder = toolRuntimeHolder(ctx)
    const provider = createEnvironmentSchemaProvider()
    holder.schemaProvider = provider
    ctx.effect(
      () => () => {
        if (holder.schemaProvider === provider) holder.schemaProvider = null
        closeEnvironmentSchemaProvider(provider)
      },
      'tool-environments.schema-provider',
    )
    bundle.environments.apply(ctx)
    await ctx.plugin(bundle.maintenance)
  },
}

export const toolEnvironmentsRow = defineRow({
  row: 'tool-environments',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [toolEnvironmentsKey],
    injects: [executionEnvironmentKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: environmentsPlugin,
})
