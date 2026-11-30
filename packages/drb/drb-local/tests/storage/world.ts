import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DrbStore } from '@omne-harness/drb'
import type { TenantId } from '@omne-harness/drb-contract'
import { createSqlDrbStore, drbSqlMaterials, type DrbTenantBinding } from '@omne-harness/drb-local'
import {
  combinationManifest,
  manifestDigest,
  type SqlMaterialCatalog,
  type SqlStorage,
} from '@omne-harness/sql-contract'
import { createSqliteStorage } from '@omne-harness/sqlite-provider'
import { config } from './config.ts'

export function temporaryRoot(): string {
  const parent = fileURLToPath(new URL('../../../../../tmp/drb-local/databases/', import.meta.url))
  mkdirSync(parent, { recursive: true })
  return realpathSync(mkdtempSync(join(parent, 'case-')))
}

export type SqlWorld = Readonly<{
  root: string
  storage: SqlStorage
  store: DrbStore
  /** Opens a tenant's domain the first time the tenant is used, as an assembly does when a tenant is created. */
  bind(tenant: TenantId): Promise<DrbTenantBinding>
  close(): Promise<void>
}>

/** Real SQLite storage with its worker threads, in a directory of its own unless one is given. */
export async function openSqlWorld(options: { root?: string } = {}): Promise<SqlWorld> {
  const root = options.root ?? temporaryRoot()
  const own = drbSqlMaterials()
  const materials: SqlMaterialCatalog = {
    catalogProtocol: 'sql-catalog/1',
    ...own,
    declaredCombinations: { tenant: null, system: null },
  }
  const participants = own.participants.map(entry => entry.participant)
  const manifest = combinationManifest({ catalog: materials, participants })
  if (manifest.kind !== 'manifest') throw new Error(JSON.stringify(manifest))
  const digest = manifestDigest(manifest.manifest)
  const created = await createSqliteStorage({
    config: config(root),
    materials,
    closeLeases: { admit: () => ({}), release: () => undefined },
  })
  if (created.kind !== 'created') throw new Error(JSON.stringify(created))
  const { storage, control } = created
  const bound = new Map<string, DrbTenantBinding>()
  async function bind(tenant: TenantId): Promise<DrbTenantBinding> {
    const known = bound.get(tenant)
    if (known !== undefined) return known
    const binding = {
      transactionDomain: `tenant/fixture/${tenant}`,
      combinationVersion: 'fixture-drb/1',
      manifestDigest: digest,
    }
    const registered = await storage.registerCombination({
      scope: { kind: 'tenant', tenant },
      ...binding,
      participants,
    })
    if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
    bound.set(tenant, binding)
    return binding
  }
  return {
    root,
    storage,
    store: createSqlDrbStore({ storage, bind }),
    bind,
    async close() {
      const closed = await control.close({ initiator: 'assembly' })
      if (closed.kind !== 'closed') throw new Error(JSON.stringify(closed))
    },
  }
}
