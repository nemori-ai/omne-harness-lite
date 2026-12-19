import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import type { FactCommandV2, SqlMaterialCatalog } from '@omne-harness/sql-contract'

export const SECRET_REVISION_PARTICIPANT = {
  participant: 'harness.secret-revision',
  protocol: 'harness-secret-revision/1',
}
export const SECRET_REVISION_TABLE = 'secret_revision'
export const SECRET_REVISION_MIGRATION = {
  owner: SECRET_REVISION_PARTICIPANT.participant,
  id: 'secret-revision-1',
}
export const secretRevisionFactSchema = z.strictObject({
  kind: z.literal('bump'),
  tenantRef: z.string().min(1),
})

/** A secret of the tenant was written: the tenant's secret revision advances in its own domain. */
export function secretRevisionCommand(tenantRef: string): FactCommandV2 {
  return {
    participant: SECRET_REVISION_PARTICIPANT.participant,
    facts: { kind: 'bump', tenantRef },
  }
}

function file(name: string) {
  const url = new URL(`./${name}.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url)
  return {
    moduleUrl: url.href,
    digest: createHash('sha256').update(readFileSync(url)).digest('hex'),
  }
}

export function secretRevisionMaterials(): Pick<SqlMaterialCatalog, 'participants' | 'migrations'> {
  const participant = file('secret-revision-participant')
  const migration = file('secret-revision-migration')
  return {
    participants: [
      {
        ...SECRET_REVISION_PARTICIPANT,
        moduleUrl: participant.moduleUrl,
        codeDigest: participant.digest,
        ownedTables: [SECRET_REVISION_TABLE],
        readTables: [],
        requiresFacts: [],
        providesFacts: [],
        allowedFunctions: [],
        grouping: 'groupable',
      },
    ],
    migrations: [
      {
        ...SECRET_REVISION_MIGRATION,
        moduleUrl: migration.moduleUrl,
        checksum: migration.digest,
        requires: [],
      },
    ],
  }
}
