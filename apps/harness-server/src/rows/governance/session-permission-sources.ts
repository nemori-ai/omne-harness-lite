import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { governanceDefinitionProjectionFact } from '@omne-harness/governance-local'
import type { FactCommandV2, SqlMaterialCatalog } from '@omne-harness/sql-contract'
import { targetSnapshotFact } from './target-snapshot.ts'

// A Session permission write lands in the session's own domain, and what it rests on is read in
// governance's: one participant answers there what the sources provided, another provides it here.

export const SESSION_PERMISSION_SOURCES = {
  participant: 'harness.session-permission-sources',
  protocol: '1',
}
export const SESSION_PERMISSION_CARRIED = {
  participant: 'harness.session-permission-carried',
  protocol: '1',
}

export const sessionPermissionSourcesSchema = z.strictObject({
  definition: z.json(),
  snapshot: z.json(),
})
export type SessionPermissionSources = z.infer<typeof sessionPermissionSourcesSchema>

export const sessionPermissionSourcesCommand = (mapped: boolean): FactCommandV2 => ({
  participant: SESSION_PERMISSION_SOURCES.participant,
  facts: { mapped },
})

export const sessionPermissionCarriedCommand = (
  sources: SessionPermissionSources,
): FactCommandV2 => ({
  participant: SESSION_PERMISSION_CARRIED.participant,
  facts: sources,
})

type Participant = SqlMaterialCatalog['participants'][number]

function participant(
  identity: typeof SESSION_PERMISSION_SOURCES,
  name: string,
  facts: Pick<Participant, 'requiresFacts' | 'providesFacts'>,
): Participant {
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  const file = new URL(`./${name}.${extension}`, import.meta.url)
  return {
    ...identity,
    moduleUrl: file.href,
    codeDigest: createHash('sha256').update(readFileSync(file)).digest('hex'),
    ownedTables: [],
    readTables: [],
    allowedFunctions: [],
    grouping: 'groupable',
    ...facts,
  }
}

export const sessionPermissionSourcesParticipant = (): Participant =>
  participant(SESSION_PERMISSION_SOURCES, 'session-permission-sources-participant', {
    requiresFacts: [governanceDefinitionProjectionFact],
    providesFacts: [],
  })

export const sessionPermissionCarriedParticipant = (): Participant =>
  participant(SESSION_PERMISSION_CARRIED, 'session-permission-carried-participant', {
    requiresFacts: [],
    providesFacts: [governanceDefinitionProjectionFact, targetSnapshotFact],
  })
