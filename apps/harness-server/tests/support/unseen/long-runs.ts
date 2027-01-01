import { createLongRuns } from '@omne-harness/long-run'
import { createMemoryLongRunStore } from '@omne-harness/long-run/testing'
import {
  beginningOf,
  createLineCalls,
  createLineHistory,
  createLineSessions,
  type LineReads,
} from '@omne-harness/long-run-session'
import { OPENED } from '@omne-harness/session-reading'
import { plain } from './goals.ts'
import type { Domain, MakesDomain } from './play.ts'
import { TENANT, type SessionWorld } from './sessions.ts'

const AGENT = { tenant: TENANT, subject: 'agent' }
const PAGE = 3
const SAID = ['message.user', 'message.system_reminder', OPENED]
const DONE = [...SAID, 'message.assistant', 'message.tool']
const ASKS = ['首页一秒内打开', '改动写进日志', '两种语言都有'].map(says => ({ says }))
const timeOf = (step: number) => new Date(1_800_000_000_000 + step * 60_000).toISOString()
const read = <T>(value: T) => ({ kind: 'read', value }) as const

/** The histories of the sessions, read as the release reads them for long runs. */
function readsOver(sessions: SessionWorld): LineReads {
  const pages =
    (kinds: readonly string[]): LineReads['saidAfter'] =>
    async ({ session, after, cursor }) => {
      const entries = sessions.entriesOf(session)
      const wanted = entries.filter(
        ({ id, kind }) => Number(id) > Number(after ?? 0) && kinds.includes(kind),
      )
      const from = Number(cursor ?? 0)
      const page = wanted.slice(from, from + PAGE)
      const next = from + PAGE < wanted.length ? String(from + PAGE) : null
      const segment = sessions.segmentAt(entries, page[0]?.id ?? 'Infinity')
      return read({ entries: page, next, segment })
    }
  const pagesBack =
    (kinds: readonly string[]): LineReads['doneBack'] =>
    async ({ session, cursor }) => {
      const entries = sessions.entriesOf(session)
      const wanted = entries.filter(({ kind }) => kinds.includes(kind))
      const upto = cursor === null ? wanted.length : Number(cursor)
      const from = Math.max(0, upto - PAGE)
      const page = wanted.slice(from, upto)
      const segment = sessions.segmentAt(entries, page[0]?.id ?? 'Infinity')
      return read({ entries: page, next: from === 0 ? null : String(from), segment })
    }
  return {
    work: sessions.work,
    head: async ({ session }) =>
      read(sessions.entriesOf(session).findLast(({ kind }) => DONE.includes(kind))?.id ?? null),
    saidAfter: pages(SAID),
    doneAfter: pages(DONE),
    doneBack: pagesBack(DONE),
    entry: async ({ session, entry }) =>
      sessions.entriesOf(session).find(({ id }) => id === entry) ?? null,
  }
}

/** The book of a work that goes from session to session: every word gets its outcome, whenever it is said. */
export const longRunDomain: MakesDomain = async (sessions): Promise<Domain> => {
  const work = await sessions.open('the work')
  const reads = readsOver(sessions)
  const store = createMemoryLongRunStore()
  const notices: string[] = []
  const stopped: string[] = []
  const { longRuns, telling, reconciling } = createLongRuns({
    store,
    authority: { decide: async () => 'permitted' },
    sessions: createLineSessions(reads, async () => {}),
    history: createLineHistory(reads, () => null),
    calls: createLineCalls(reads, {
      async stop(_tenant, _session, call) {
        stopped.push(call)
        return 'closed'
      },
    }),
    handoffs: { lift: async () => 'lifted' },
    notices: {
      async stuck(_tenant, { text }) {
        notices.push(text)
        return 'settled'
      },
    },
    hints: { wake: () => {} },
    clock: { now: () => timeOf(sessions.state.step) },
    beginning: beginningOf,
    limits: { sendsOn: 3 },
  })
  const refs: string[] = []
  let book: unknown = null
  const askOf = (pick: number) => `R${String((pick % ASKS.length) + 1)}` as `R${number}`
  await sessions.says(work, '开始')
  await sessions.takesUp(work)
  await longRuns.open(AGENT, {
    session: sessions.nameOf(work),
    operation: 'open',
    call: 'call',
    asks: ASKS,
  })
  return {
    work,
    acts: {
      says: {
        by: 'other',
        does: ({ at, step }) => sessions.says(at, `第 ${String(step)} 句`),
      },
      records: {
        by: 'agent',
        async does({ at, pick, step }) {
          await sessions.takesUp(at)
          const recording = {
            words: 'new',
            ...(pick % 3 === 0
              ? { changes: [{ ask: askOf(pick), says: `第 ${String(step)} 种说法` }] }
              : { aside: '只是说一声' }),
          } as const
          const given = { session: at, operation: `record-${String(step)}`, recording }
          return plain(await longRuns.record(AGENT, given))
        },
      },
      looks: {
        by: 'agent',
        async does({ at }) {
          await sessions.takesUp(at)
          refs.push(sessions.calls(at, 'Look', { at: 'the page' }, 'fast').ref)
        },
      },
      meets: {
        by: 'agent',
        async does({ at, pick, step }) {
          const calls = [refs[pick % Math.max(refs.length, 1)] ?? 's1:call_1']
          const proofs = [{ ask: askOf(pick), saw: '很快', again: '再看一眼', calls }]
          return plain(
            await longRuns.meet(AGENT, { session: at, operation: `meet-${String(step)}`, proofs }),
          )
        },
      },
      waits: {
        by: 'agent',
        async does({ at, pick, step }) {
          const waits = [
            { for: 'event', event: '定稿' },
            { for: 'time', until: timeOf(step + 1 + (pick % 5)) },
            { for: 'time', until: timeOf(step + 3) },
            null,
          ] as const
          const wait = waits[pick % waits.length] ?? null
          const hands = [{ ask: askOf(pick), wait }]
          return plain(
            await longRuns.wait(AGENT, { session: at, operation: `wait-${String(step)}`, hands }),
          )
        },
      },
      reads: { by: 'other', does: async ({ at }) => plain(await telling.told(TENANT, at)) },
      stops: {
        by: 'agent',
        async does({ at, step }) {
          await sessions.takesUp(at)
          const answer = await telling.ending(AGENT, { session: at, check: `end-${String(step)}` })
          if (answer.kind === 'done' && answer.value.kind === 'pass') await sessions.rests(at)
          return plain(answer)
        },
      },
    },
    async goesOn() {
      await reconciling.reconcile(TENANT)
      book = await store.load(TENANT, sessions.nameOf(work), null)
    },
    kept: () => ({
      book: plain(book),
      items: store.items(TENANT, sessions.nameOf(work)),
      notices,
      stopped,
    }),
  }
}
