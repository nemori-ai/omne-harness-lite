import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import {
  SessionHistoryIndexService,
  sessionHistoryIndexKey,
} from '@omne-harness/session-cordis-contract/cordis'
import type { IndexWriter } from '@omne-harness/session-search'
import { createSqliteHistoryIndex } from '@omne-harness/session-search-sqlite'
import { fail } from '@omne-harness/operation-result'
import { z } from 'zod'
import {
  OUTBOUND_GATE_KEY,
  mayLeave,
  outboundGateOf,
  scopeOfTenant,
  type BeforeOutbound,
} from '../../outbound-gate.ts'
import { tenantCodec } from '@omne-harness/legal-identity'
import { localityKey, type HeldJob, type Locality } from '../../locality/index.ts'
import { defineRow, type RowHandle } from '../../row.ts'

type HistoryIndex = SessionHistoryIndexService['index']

/** The index keeps its own files: it takes in only what of the log is on disk, so it never runs ahead of the log. */
export function indexingOnDisk(
  index: HistoryIndex,
  pass: BeforeOutbound,
  writer?: IndexWriter,
): HistoryIndex {
  return {
    ...(writer === undefined ? {} : { writer }),
    state: tenant => index.state(tenant),
    candidates: input => index.candidates(input),
    closest: input => index.closest(input),
    covers: (tenant, generation) => index.covers(tenant, generation),
    beginRebuild: (tenant, total) => index.beginRebuild(tenant, total),
    adopt: (tenant, generation) => index.adopt(tenant, generation),
    compact: (tenant, pages) => index.compact(tenant, pages),
    async append(input) {
      if (!(await mayLeave(pass, scopeOfTenant(input.tenant)))) return fail('unavailable')
      return index.append(input)
    },
  }
}

/** The files of a tenant's index are written by the process its tenant job runs in; where no units are told of, by this one. */
export function tenantWriter(ctx: Context): IndexWriter {
  let held: HeldJob | undefined
  const told = new Set<Parameters<IndexWriter['gained']>[0]>()
  ctx.inject([localityKey], child => {
    const mine = (child.get(localityKey) as Locality).job('history-index', tenant => {
      const parsed = tenantCodec.parse(tenant)
      if (!parsed.ok) return
      for (const tell of told) tell(parsed.value)
    })
    child.effect(() => {
      held = mine
      return () => {
        mine.withdraw()
        if (held === mine) held = undefined
      }
    }, 'session-history-index.writer')
  })
  return {
    here: tenant =>
      held === undefined ? Promise.resolve(true) : Promise.resolve(held.holding(tenant)),
    gained(tell) {
      told.add(tell)
      return () => void told.delete(tell)
    },
  }
}

export const sessionHistoryIndexRowConfigSchema = z.strictObject({
  /** Where the index files of all tenants live: its own directory, outside the storage root. */
  root: z.string().refine(isAbsolute, 'root must be an absolute path'),
  idleMs: z.number().int().nonnegative().max(2147483647).optional(),
})

class HistoryIndexImpl extends SessionHistoryIndexService {
  readonly index: SessionHistoryIndexService['index']
  constructor(ctx: Context, index: SessionHistoryIndexService['index']) {
    super(ctx)
    this.index = index
  }
}

async function body(ctx: Context, raw: unknown): Promise<RowHandle> {
  const { root, idleMs } = sessionHistoryIndexRowConfigSchema.parse(raw)
  const index = createSqliteHistoryIndex({ root, ...(idleMs === undefined ? {} : { idleMs }) })
  new HistoryIndexImpl(ctx, indexingOnDisk(index, outboundGateOf(ctx), tenantWriter(ctx)))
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
