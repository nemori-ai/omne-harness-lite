// The storage of a state directory as the build before the per-owner domains left it, kept as text
// beside this file and written back into a database per tenant.
import { cpSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { domainFileOf } from '@omne-harness/sqlite-provider'
import { deriveTransactionDomain } from '../../../../src/rows/session-storage/directory.ts'
import { TENANT_A, TENANT_B, textOf } from './tree.ts'

const LAYOUT_1 = fileURLToPath(new URL('./layout-1/', import.meta.url))
const TENANTS = { 'tenant-a': TENANT_A, 'tenant-b': TENANT_B } as const

/** The stamp that build wrote beside the storage. */
export const LAYOUT_1_STAMP = {
  writtenBy: 'harness-server@0.0.0',
  formats: { 'state-directory': 1, 'session-composite': 36 },
}

export const layout1TenantFile = (storageRoot: string, tenant: string): string =>
  domainFileOf(storageRoot, deriveTransactionDomain(tenant))

/** Writes the storage of layout 1 under `storageRoot` and answers its directory file. */
export function writeLayout1(storageRoot: string): string {
  mkdirSync(join(storageRoot, 'domains'), { recursive: true })
  const directoryFile = join(storageRoot, 'tenant-domains.json')
  cpSync(join(LAYOUT_1, 'tenant-domains.json'), directoryFile)
  for (const [name, tenant] of Object.entries(TENANTS)) {
    const db = new DatabaseSync(layout1TenantFile(storageRoot, textOf(tenant)))
    db.exec(`BEGIN;\n${readFileSync(join(LAYOUT_1, `${name}.sql`), 'utf8')}COMMIT;`)
    db.close()
  }
  return directoryFile
}
