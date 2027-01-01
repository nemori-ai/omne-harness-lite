import type { Context } from '@deepseek-ai/cordis'
import type { At } from '@omne-harness/guardian-contract'
import type { LogEntry, SessionReads } from '@omne-harness/guardian-session'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { EntryId, HistoryEntry, HistoryPage, SessionId } from '@omne-harness/session-contract'
import {
  sessionKey,
  sessionSearchKey,
  type SessionService,
} from '@omne-harness/session-cordis-contract/cordis'
import { plainEntry } from '@omne-harness/session-reading'
import type { SearchQuery } from '@omne-harness/session-search'
import type { GuardianHost, SessionAt } from './host.ts'

const PAGE_BYTES = 1_048_576
/** A log longer than this many pages at once is not read to its end: it counts as not read. */
const PAGES = 256
const HITS = 100
const KINDS: SearchQuery['kinds'] = [
  'message.user',
  'message.assistant',
  'message.tool',
  'message.system_reminder',
]

export function sessionAt({ tenant, session }: At): SessionAt | null {
  const legal = tenantCodec.parse(tenant)
  return legal.ok ? { tenant: legal.value, session: session as SessionId } : null
}

const queryOf = (session: SessionId, value: string): SearchQuery => ({
  scope: { kind: 'sessions', sessions: [session] },
  archived: 'all',
  workspace: null,
  from: null,
  to: null,
  kinds: KINDS,
  parts: ['words', 'call'],
  modelReadable: 'only',
  content: { kind: 'literals', all: [value], caseSensitive: true },
})

const entryOf = (entry: HistoryEntry): LogEntry => {
  const at = entry.at === undefined ? Number.NaN : Date.parse(entry.at)
  return { ...plainEntry(entry), atMs: Number.isNaN(at) ? null : at }
}

/** The logs as the session itself reads them. */
export function sessionReadsOf(ctx: Context, host: GuardianHost): SessionReads {
  const scope = ctx.intercept(sessionKey, { caller: 'reader' })
  async function opened(at: At) {
    const legal = sessionAt(at)
    if (legal === null) return null
    const issued = await host.workPrincipals(ctx)?.forSession({ actor: 'maintainer', ...legal })
    const service = scope.get(sessionKey, false) as SessionService | undefined
    if (issued === undefined || service === undefined || 'failure' in issued) return null
    return { history: service.history, access: { principal: issued.ok, ...legal } }
  }

  return {
    async after(at, entry, kinds) {
      const open = await opened(at)
      if (open === null) return null
      const { history, access } = open
      const reading = { ...access, kinds, pageBytes: PAGE_BYTES }
      const entries: LogEntry[] = []
      let page = await (entry === null
        ? history.begin({ ...reading, from: null, direction: 'forward' })
        : history.since({ ...reading, after: entry as EntryId }))
      for (let left = PAGES; left > 0; left -= 1) {
        if ('failure' in page) return null
        const read: HistoryPage = page.ok
        entries.push(...read.entries.map(entryOf))
        if (read.exhausted || read.next === null) return entries
        page = await history.next({ ...access, cursor: read.next })
      }
      return null
    },
    async cameFrom(at) {
      const legal = sessionAt(at)
      return legal === null ? null : host.cameFrom(ctx, legal)
    },
    async find(at, value) {
      const open = await opened(at)
      const search = ctx.get(sessionSearchKey, false)
      if (open === null || search === undefined) return null
      const { principal, tenant, session } = open.access
      const query = queryOf(session, value)
      const page = await search.search({ principal, tenant, query, cursor: null, pageSize: HITS })
      if ('failure' in page) return null
      const { hits, next, complete, incomplete, unplaced } = page.ok
      return {
        hits: hits.map(({ position, kind, at: atMs }) => ({ entry: position, kind, atMs })),
        whole: next === null && complete && incomplete === null && unplaced === 0,
      }
    },
    async entry(at, id) {
      const open = await opened(at)
      if (open === null) return null
      const { history, access } = open
      const read = await history.readEntry({ ...access, entry: id as EntryId, kinds: KINDS })
      return 'failure' in read || read.ok === null ? null : entryOf(read.ok)
    },
  }
}
