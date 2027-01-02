import { z } from 'zod'
import { observeToolLedgerCommit, createToolSweep } from '@omne-harness/tool'
import { telemetryKey } from '@omne-harness/telemetry-cordis-contract/cordis'
import type { SqlStorage, TenantDomainLookup, TenantDomains } from '@omne-harness/sql-contract'
import {
  storageKey,
  slotDomainLookupKey,
  tenantDomainsKey,
} from '@omne-harness/sql-contract/cordis'
import { createSqlToolBodyStore, createSqlToolLedgerStore } from '@omne-harness/tool-storage-sql'
import { createLocalCallRecords } from '@omne-harness/tool-host-local'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { runTimeOf } from '../../entry/time.ts'
import { defineRow } from '../../row.ts'
import { monotonicClock } from '../../shutdown.ts'
import { SLOT_DOMAIN_PARTICIPANTS, compositeManifestDigest } from '../session-storage/composite.ts'
import { storageCatalog } from '../storage/catalog.ts'
import { processInstance } from '../telemetry/instance.ts'
import { createBodySweep } from '../tool-runtime/body-sweep.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { startSweepRunner } from '../tool-runtime/sweep-runner.ts'
import { createToolLifecycleTelemetry } from '../tool-runtime/telemetry.ts'

const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
export const toolBodySweepConfig = z.strictObject({
  combinationVersion: z.string().min(1).max(1024),
  ledgerCommitAttempts: positive,
  orphanGraceMs: positive,
  intervalMs: z.number().int().min(1).max(2_147_483_647),
  limit: z.number().int().min(1).max(1000),
})

export const toolBodySweepRow = defineRow({
  row: 'tool-body-sweep',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [
      storageKey,
      slotDomainLookupKey,
      tenantDomainsKey,
      TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
      telemetryKey,
    ],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'business' },
  Config: toolBodySweepConfig,
  async body(ctx, raw) {
    const config = toolBodySweepConfig.parse(raw)
    const manifest = compositeManifestDigest(storageCatalog(), SLOT_DOMAIN_PARTICIPANTS)
    if (manifest.kind === 'invalid') throw new Error('tool body sweep: invalid storage manifest')
    const options = {
      storage: ctx.get(storageKey) as SqlStorage,
      domains: ctx.get(slotDomainLookupKey) as TenantDomainLookup,
      combination: {
        combinationVersion: config.combinationVersion,
        manifestDigest: manifest.digest,
      },
    }
    const logger = ctx.logger('tool-body-sweep')
    const holder = toolRuntimeHolder(ctx)
    const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown>
    const scanner: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
    const store = createSqlToolLedgerStore({
      ...options,
      tenants: () => directory.enumerate({ principal: scanner }),
    })
    const { bodyPermitKey: permitKey, bodyClock: clock } = holder
    const sweep = createToolSweep(
      {
        ...store,
        commit: observeToolLedgerCommit(
          store.commit,
          createToolLifecycleTelemetry(() => ctx.get(telemetryKey, false), processInstance),
        ),
      },
      { store: createSqlToolBodyStore({ ...options, permitKey, clock }), permitKey, clock },
      config.ledgerCommitAttempts,
      {
        graceMs: config.orphanGraceMs,
        hostRecords: createLocalCallRecords(store),
        untold: (call, failure) =>
          logger.warn('the records of call %s are kept for now: %s', call, failure.kind),
      },
    )
    const schedule = createBodySweep({
      domains: directory,
      scanner,
      clock,
      sweep: sweep.sweep,
      dueIndex: store.due,
      due: holder.bodyDue,
      limit: config.limit,
      warn: message => logger.warn(message),
    })
    const runner = startSweepRunner({
      sweep: schedule,
      due: holder.bodyDue,
      time: runTimeOf(ctx),
      intervalMs: config.intervalMs,
      report(result) {
        if ('failure' in result) logger.warn('body sweep step failed: %s', result.failure.kind)
      },
      warn: error => logger.warn('a body sweep round failed: %s', String(error)),
    })
    ctx.effect(
      () => () =>
        runner.close().catch(() => {
          logger.warn('body sweep close failed')
        }),
      'tool-body-sweep.close',
    )
    return {
      async stop(deadline) {
        const closing = runner.close().then(
          () => ({ kind: 'settled' as const }),
          () => ({ kind: 'failed' as const, detail: 'body sweep close failed' }),
        )
        const timer = monotonicClock.after(deadline - monotonicClock.now())
        try {
          return await Promise.race([
            closing,
            timer.promise.then(() => ({
              kind: 'incomplete' as const,
              detail: 'body sweep is still draining',
            })),
          ])
        } finally {
          timer.cancel()
        }
      },
    }
  },
})
