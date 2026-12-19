import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import type { ReadHandlerDescriptor } from '@omne-harness/sql-contract'
import { SECRET_REVISION_MIGRATION, SECRET_REVISION_TABLE } from './secret-revision.ts'

export const SETTINGS_REVISION_READ = 'harness.settings-revision'
export const SETTINGS_REVISION_PROTOCOL = 'harness-settings-revision/1'
export const settingsRevisionResultSchema = z.strictObject({
  revision: z.string().min(1),
})

/** A reading of every axis that moves when a setting or a secret of the tenant changes, never when a read keeps its ledger. */
export function settingsRevisionReadHandler(): ReadHandlerDescriptor {
  const url = new URL(
    `./settings-revision-handler.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`,
    import.meta.url,
  )
  return {
    handler: SETTINGS_REVISION_READ,
    protocol: SETTINGS_REVISION_PROTOCOL,
    moduleUrl: url.href,
    codeDigest: createHash('sha256').update(readFileSync(url)).digest('hex'),
    ordering: 'snapshot',
    readTables: ['st_states', 'st_targets', SECRET_REVISION_TABLE],
    requiresMigrations: [
      { owner: 'settings.persistence', id: 'settings-1' },
      { owner: 'settings.targets', id: 'settings-targets-1' },
      SECRET_REVISION_MIGRATION,
    ],
    maxRowsRead: 16,
    maxOutputBytes: 4096,
  }
}

export async function readSettingsRevision(
  ctx: Pick<Context, 'storage' | 'tenantDomainLookup'>,
  handler: ReadHandlerDescriptor | undefined,
  tenantRef: string,
): Promise<string | undefined> {
  if (handler === undefined) return undefined
  try {
    const found = await ctx.tenantDomainLookup.lookup({ tenant: tenantRef })
    if (found.kind !== 'ready') return undefined
    const read = await ctx.storage.read({
      domain: found.domain,
      handler: handler.handler,
      protocol: handler.protocol,
      requestKey: randomUUID(),
      input: null,
    })
    if (read.kind !== 'read') return undefined
    const parsed = settingsRevisionResultSchema.safeParse(read.output)
    return parsed.success ? parsed.data.revision : undefined
  } catch {
    return undefined
  }
}
