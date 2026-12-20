import { Context } from '@deepseek-ai/cordis'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { sessionStorageRow } from '../../../src/rows/session-storage/index.ts'
import { deriveTransactionDomain } from '../../../src/rows/session-storage/directory.ts'
import { TENANT_A, TENANT_B, textOf } from '../storage/fixtures/tree.ts'

async function assembly(
  register: SqlStorage['registerCombination'],
  tenants: readonly string[] = [textOf(TENANT_A), textOf(TENANT_B)],
) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'registration-lifecycle-')))
  const file = join(directory, 'tenants.json')
  writeFileSync(
    file,
    JSON.stringify({
      format: 'tenant-domain-directory/1',
      domainRule: 'organization-account/1',
      tenants,
    }),
  )
  const root = new Context()
  root.logger.exporter({ levels: { default: 0 }, export: () => {} })
  const registered = vi.fn()
  const dependency = await root.plugin({
    apply(ctx: Context) {
      ctx.provide('storage', {
        database: {},
        registerCombination: register,
        [Symbol.for('@omne-harness/sqlite-provider/units')]: {
          hold: async () => ({ kind: 'opened', epoch: 1 }),
          holding: () => 1,
          stand: async () => ({
            kind: 'opened',
            epoch: 1,
            committed: { generation: 1, seq: 0 },
            lastByOthers: 0,
          }),
          position: async () => ({ kind: 'at', position: { generation: 1, seq: 0 } }),
          present: async () => 'present',
          heldFile: () => undefined,
          letGo: () => () => undefined,
          leftBy: async () => [],
          peers: {
            self: 'alone',
            answer: () => () => undefined,
            ask: async () => ({ kind: 'unknown', diagnostic: 'unit_holder_unreachable' }),
            holderOf: async () => ({ owner: 'alone', live: true }),
          },
          workers: {
            state: () => ({ limit: 32, used: 0, waiting: 0 }),
            limit: async () => undefined,
          },
          notices: { subscribe: () => () => undefined },
        },
      })
      ctx.provide('sessionAccessCheck', {})
      ctx.provide('s0.assemblyLifecycle', { register: registered })
    },
  })
  const row = root.plugin(sessionStorageRow, {
    combinationVersion: 'registration-current',
    directoryFile: file,
    domainRule: 'organization-account/1',
  })
  return {
    root,
    dependency,
    row,
    registered,
    close: async () => {
      await root.fiber.dispose()
      rmSync(directory, { recursive: true, force: true })
    },
  }
}

it('publishes services only after all existing tenants are registered', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const register = vi.fn<SqlStorage['registerCombination']>(async input => {
    entered.resolve()
    await release.promise
    return { kind: 'registered', registration: input }
  })
  const app = await assembly(register)
  try {
    await entered.promise
    expect(app.root.get('tenantDomainLookup', false)).toBeUndefined()
    expect(app.registered).not.toHaveBeenCalled()
    release.resolve()
    await app.row
    // Each existing tenant registers its own domain and its execution slot's domain.
    expect(register).toHaveBeenCalledTimes(4)
    expect(new Set(register.mock.calls.map(([input]) => input.transactionDomain))).toEqual(
      new Set([
        deriveTransactionDomain(textOf(TENANT_A)),
        deriveTransactionDomain(textOf(TENANT_B)),
        `slot/${textOf(TENANT_A)}/local`,
        `slot/${textOf(TENANT_B)}/local`,
      ]),
    )
    expect(app.root.get('tenantDomainLookup', false)).toBeDefined()
    expect(app.registered).toHaveBeenCalledTimes(1)
  } finally {
    release.resolve()
    await app.close()
  }
})

it('does not publish or retry unknown registration after dependency withdrawal', async () => {
  const entered = Promise.withResolvers<void>()
  const reply = Promise.withResolvers<void>()
  const register = vi.fn<SqlStorage['registerCombination']>(async input => {
    entered.resolve()
    await reply.promise
    return {
      kind: 'unknown',
      key: {
        scope: input.scope,
        transactionDomain: input.transactionDomain,
        combinationVersion: input.combinationVersion,
      },
      diagnostic: 'reply lost',
    }
  })
  const app = await assembly(register)
  try {
    await entered.promise
    const retiring = app.dependency.dispose()
    reply.resolve()
    await Promise.all([retiring, app.row.then(() => {})])
    expect(app.row.state).toBe(0)
    expect(register).toHaveBeenCalledTimes(1)
    expect(app.root.get('tenantDomainLookup', false)).toBeUndefined()
    expect(app.registered).not.toHaveBeenCalled()
  } finally {
    reply.resolve()
    await app.close()
  }
})

it('does not publish services when an existing tenant registration fails', async () => {
  const register = vi.fn<SqlStorage['registerCombination']>(async () => ({
    kind: 'rejected_before_accept',
    reason: 'registration_conflict',
    diagnostic: null,
  }))
  const app = await assembly(register)
  try {
    await expect(app.row).rejects.toThrow(
      'current combination registration failed: registration rejected: registration_conflict',
    )
    expect(register).toHaveBeenCalledTimes(1)
    expect(app.root.get('tenantDomainLookup', false)).toBeUndefined()
    expect(app.registered).not.toHaveBeenCalled()
  } finally {
    await app.close()
  }
})

it('tells whoever listens of a tenant registered after the services are published, until they stop listening', async () => {
  const register = vi.fn<SqlStorage['registerCombination']>(async input => ({
    kind: 'registered',
    registration: input,
  }))
  const app = await assembly(register, [])
  try {
    await app.row
    const told: string[] = []
    const stop = app.root.tenantRegistrations.subscribe(tenant => told.push(tenant))
    const registration = app.root.tenantDomainRegistration
    expect(await registration.ensure({ tenant: textOf(TENANT_B) })).toEqual({ kind: 'ready' })
    expect(await registration.ensure({ tenant: textOf(TENANT_B) })).toEqual({ kind: 'ready' })
    expect(told).toEqual([textOf(TENANT_B)])
    stop()
    expect(await registration.ensure({ tenant: textOf(TENANT_A) })).toEqual({ kind: 'ready' })
    expect(told).toEqual([textOf(TENANT_B)])
  } finally {
    await app.close()
  }
})
