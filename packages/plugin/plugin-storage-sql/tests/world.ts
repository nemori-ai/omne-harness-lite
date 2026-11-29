import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createSqlPluginData,
  pluginSqlMaterials,
  type PluginData,
  type TenantBinding,
} from '@omne-harness/plugin-storage-sql'
import {
  combinationManifest,
  manifestDigest,
  type SqlIdentity,
  type SqlMaterialCatalog,
} from '@omne-harness/sql-contract'
import { createSqliteStorage } from '@omne-harness/sqlite-provider'
import { config } from './config.ts'

export function temporaryRoot(): string {
  const parent = fileURLToPath(
    new URL('../../../../tmp/plugin-storage-sql/databases/', import.meta.url),
  )
  mkdirSync(parent, { recursive: true })
  return realpathSync(mkdtempSync(join(parent, 'case-')))
}

/** Which commits a blur reaches: one that makes a change visible, or one that only lays pieces down. */
export type CommitKind = 'visible' | 'pieces'

export type PluginWorld = Readonly<{
  data: PluginData
  /** From now on the tenants are not bound: every read and write meets no storage domain. */
  unbind(): void
  /** The next commit of this kind answers that its outcome is not known; `landed` says whether it committed first. */
  blur(kind: CommitKind, landed: boolean): void
  /** The identities committed so far, by kind, and how many receipts were released. */
  commits(): Readonly<{ visible: number; pieces: number; released: number }>
  /** Before the next visible commit, another writer over the same storage does `act` first. */
  meanwhile(act: (other: PluginData) => Promise<unknown>): void
  close(): Promise<void>
}>

/** Real SQLite storage in a directory; a tenant's domain opens the first time the tenant is used. */
export async function openPluginWorld(
  root = temporaryRoot(),
  now: () => number = () => 1_700_000_000_000,
): Promise<PluginWorld> {
  const own = pluginSqlMaterials()
  const materials: SqlMaterialCatalog = {
    catalogProtocol: 'sql-catalog/1',
    ...own,
    declaredCombinations: { tenant: null, system: null },
  }
  const participants = own.participants.map(entry => entry.participant)
  const manifest = combinationManifest({ catalog: materials, participants })
  if (manifest.kind !== 'manifest') throw new Error(JSON.stringify(manifest))
  const digest = manifestDigest(manifest.manifest)
  const leases = new Set<object>()
  const created = await createSqliteStorage({
    config: config(root),
    materials,
    closeLeases: {
      admit() {
        const lease = {}
        leases.add(lease)
        return lease
      },
      release(lease) {
        leases.delete(lease)
      },
    },
  })
  if (created.kind !== 'created') throw new Error(JSON.stringify(created))
  const { storage: real, control } = created
  let bound = true
  const blurred = new Map<CommitKind, boolean>()
  let before: ((other: PluginData) => Promise<unknown>) | null = null
  let other: PluginData | null = null
  const counted = { visible: 0, pieces: 0, released: 0 }
  const kindOf = (identity: SqlIdentity): CommitKind =>
    identity.recall === 'never' ? 'pieces' : 'visible'
  const storage: typeof real = Object.assign(Object.create(real) as typeof real, {
    async commit(...args: Parameters<typeof real.commit>) {
      const kind = kindOf(args[0].identity)
      const act = kind === 'visible' ? before : null
      before = act === null ? before : null
      if (act !== null && other !== null) await act(other)
      counted[kind] += 1
      counted.released += args[0].releases?.length ?? 0
      const landed = blurred.get(kind)
      if (landed === undefined) return real.commit(...args)
      blurred.delete(kind)
      if (landed) await real.commit(...args)
      return { kind: 'unknown', identity: args[0].identity, diagnostic: 'blurred' } as const
    },
  })
  const known = new Map<string, TenantBinding>()
  async function bind(tenant: string): Promise<TenantBinding | null> {
    if (!bound) return null
    const had = known.get(tenant)
    if (had !== undefined) return had
    const binding = {
      transactionDomain: `tenant/fixture/${tenant}`,
      combinationVersion: 'fixture-plugin/1',
      manifestDigest: digest,
    }
    const registered = await storage.registerCombination({
      scope: { kind: 'tenant', tenant },
      ...binding,
      participants,
    })
    if (registered.kind !== 'registered') throw new Error(JSON.stringify(registered))
    known.set(tenant, binding)
    return binding
  }
  other = createSqlPluginData({ storage, bind, now })
  return {
    data: createSqlPluginData({ storage, bind, now }),
    unbind() {
      bound = false
    },
    blur(kind, landed) {
      blurred.set(kind, landed)
    },
    commits: () => ({ ...counted }),
    meanwhile(act) {
      before = act
    },
    async close() {
      const closed = await control.close({ initiator: 'assembly' })
      if (closed.kind !== 'closed') throw new Error(JSON.stringify(closed))
    },
  }
}
