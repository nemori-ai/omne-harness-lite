import type { GuardianPorts, Words } from '@omne-harness/guardian'
import type { At, Said } from '@omne-harness/guardian-contract'
import { KINDS, readOn, UNREAD, type LogRead, type Uttered } from './log.ts'
import type { ChangedIn } from './made.ts'
import type { SessionReads } from './ports.ts'

/** More than work at once: a log is read on from where it was read to, and from the beginning only once. */
const LOGS_KEPT = 256
/** No work is handed further down than this. */
const DEEPEST = 8

export type SessionLogs = Readonly<{ read(at: At): Promise<LogRead | null> }>

export function createSessionLogs(
  reads: Pick<SessionReads, 'after'>,
  changedIn: ChangedIn,
): SessionLogs {
  const kept = new Map<string, LogRead>()
  return {
    async read(at) {
      const key = JSON.stringify([at.tenant, at.session])
      const known = kept.get(key) ?? UNREAD
      const entries = await reads.after(at, known.through, KINDS)
      if (entries === null) return null
      const read = readOn(known, entries, changedIn)
      kept.delete(key)
      kept.set(key, read)
      for (const oldest of kept.keys()) {
        if (kept.size <= LOGS_KEPT) break
        kept.delete(oldest)
      }
      return read
    },
  }
}

type Heard = Readonly<{ last: string; said: readonly Said[]; drafted: readonly string[] }>
const heardOf = (said: readonly Uttered[], drafted: readonly string[]): Heard => ({
  last: said.at(-1)?.entry ?? '',
  said: said.map(({ text, answering }) =>
    answering === undefined ? { text } : { text, answering },
  ),
  drafted,
})
/** Of a time nobody knows, nothing is said to have been before. */
const until = (said: readonly Uttered[], ms: number | null) =>
  said.filter(({ atMs }) => ms !== null && atMs !== null && atMs <= ms)
/** Both move the last word: the person may say more where the work came from, too. */
const after = (before: Heard, own: Heard): Heard => ({
  last: `${before.last}/${own.last}`,
  said: [...before.said, ...own.said],
  drafted: [...before.drafted, ...own.drafted],
})

/** What the person said themselves in a work, followed up to where the work came from. */
export function createSaid(
  reads: Pick<SessionReads, 'cameFrom'>,
  logs: SessionLogs,
): GuardianPorts['words'] {
  /** `before`: only what was said by then. */
  async function heard(at: At, before: number | 'now', deep: number): Promise<Heard | null> {
    if (deep > DEEPEST) return null
    const [read, from] = await Promise.all([logs.read(at), reads.cameFrom(at)])
    if (read === null || from === null) return null
    const said = before === 'now' ? read.said : until(read.said, before)
    const own = heardOf(said, read.drafted)
    if (from.kind === 'main') return own
    if (from.kind === 'job') {
      const { purpose, by } = from
      if (by === 'person') return after({ last: '', said: [{ text: purpose }], drafted: [] }, own)
      const draft: Heard = { last: '', said: [], drafted: [purpose] }
      if (by === null) return after(draft, own)
      const asked = await heard({ ...at, session: by.session }, by.atMs, deep + 1)
      return asked === null ? null : after(after(asked, draft), own)
    }
    const when = from.kind === 'child' ? before : (read.sinceMs ?? 0)
    const above = await heard({ ...at, session: from.session }, when, deep + 1)
    return above === null ? null : after(above, own)
  }

  return {
    async read(at): Promise<Words | 'unavailable'> {
      const found = await heard(at, 'now', 0)
      return found === null ? 'unavailable' : { line: at.session, ...found }
    },
  }
}
