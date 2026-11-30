import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import {
  SessionHistoryIndexService,
  sessionHistoryIndexKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { createSqliteHistoryIndex } from '@omne-harness/session-search-sqlite'
import { fail } from '@omne-harness/operation-result'
import { z } from 'zod'
import {
  OUTBOUND_GATE_KEY,
  outboundGateOf,
  scopeOfTenant,
  type BeforeOutbound,
} from '../../outbound-gate.ts'
import { defineRow, type RowHandle } from '../../row.ts'

type HistoryIndex = SessionHistoryIndexService['index']

/** The index keeps its own files: it takes in only what of the log is on disk, so it never runs ahead of the log. */
export function indexingOnDisk(index: HistoryIndex, pass: BeforeOutbound): HistoryIndex {
  return {
    state: tenant => index.state(tenant),
    candidates: input => index.candidates(input),
    covers: (tenant, generation) => index.covers(tenant, generation),
    beginRebuild: (tenant, total) => index.beginRebuild(tenant, total),
    adopt: (tenant, generation) => index.adopt(tenant, generation),
    compact: (tenant, pages) => index.compact(tenant, pages),
    async append(input) {
      try {
        await pass(scopeOfTenant(input.tenant))
      } catch {
        return fail('unavailable')
      }
      return index.append(input)
    },
  }
}

export const sessionHistoryIndexRowConfigSchema = z.strictObject({
  /** Where the index files of all tenants live: its own directory, outside the storage root. */
  root: z.string().refine(isAbsolute, 'root must be an absolute path'),
})

class HistoryIndexImpl extends SessionHistoryIndexService {
  readonly index: SessionHistoryIndexService['index']
  constructor(ctx: Context, index: SessionHistoryIndexService['index']) {
    super(ctx)
    this.index = index
  }
}

async function body(ctx: Context, raw: unknown): Promise<RowHandle> {
  const { root } = sessionHistoryIndexRowConfigSchema.parse(raw)
  const index = createSqliteHistoryIndex({ root })
  new HistoryIndexImpl(ctx, indexingOnDisk(index, outboundGateOf(ctx)))
  return {
    async stop() {
      await index.close()
      return { kind: 'settled' as const }
    },
  }
}

/** The history index: files and two threads of its own, apart from the storage provider. */
export const sessionHistoryIndexRow = defineRow({
  row: 'session-history-index',
  implementation: 'real',
  swap: { way: 'restart', why: 'it owns the history index directory and its worker thread' },
  manifest: {
    provides: [sessionHistoryIndexKey],
    injects: [OUTBOUND_GATE_KEY],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: sessionHistoryIndexRowConfigSchema,
  body,
})
