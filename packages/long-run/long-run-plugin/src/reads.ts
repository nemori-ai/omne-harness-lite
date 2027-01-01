import type { Context } from '@deepseek-ai/cordis'
import type { LineReads } from '@omne-harness/long-run-session'
import type { EntryId } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import {
  OPENED,
  pagesBack,
  pagesOf,
  plainEntry,
  type HistoryOf,
} from '@omne-harness/session-reading'
import type { LongRunHost } from './host.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
const SAID = ['message.user', 'message.system_reminder', OPENED]
const DONE = [...SAID, 'message.assistant', 'message.tool']
const HEAD_BYTES = 65_536

/** What long runs ask of Session as this release answers it: a history is read as the session itself, and what the system says goes out as the system principal of long runs. */
export function lineReadsOf(ctx: Context, host: LongRunHost): LineReads {
  const scope = ctx.intercept(sessionKey, { caller: 'reader' })
  const historyOf: HistoryOf = async at => {
    const issued = await host.workPrincipals(ctx)?.forSession({ actor: 'maintainer', ...at })
    const service = scope.get(sessionKey, false) as SessionService | undefined
    if (issued === undefined || service === undefined || !('ok' in issued)) return undefined
    return { history: service.history, access: { principal: issued.ok, ...at } }
  }
  return {
    work: host.work(ctx, host.system(ctx)),
    async head(at) {
      const found = await historyOf(at)
      if (found === undefined) return UNAVAILABLE
      const reading = { ...found.access, kinds: DONE, pageBytes: HEAD_BYTES }
      const page = await found.history.begin({ ...reading, from: null, direction: 'backward' })
      return 'ok' in page ? { kind: 'read', value: page.ok.entries[0]?.id ?? null } : UNAVAILABLE
    },
    saidAfter: pagesOf(historyOf, SAID),
    doneAfter: pagesOf(historyOf, DONE),
    doneBack: pagesBack(historyOf, DONE),
    async entry({ entry, ...at }) {
      const found = await historyOf(at)
      if (found === undefined) return null
      const read = await found.history.readEntry({
        ...found.access,
        entry: entry as EntryId,
        kinds: SAID,
      })
      return 'ok' in read && read.ok !== null ? plainEntry(read.ok) : null
    },
  }
}
