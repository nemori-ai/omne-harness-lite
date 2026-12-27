import {
  actingIn,
  aheadOf,
  type CopyLandings,
  type CopyMark,
  type CopyUpkeep,
  type LandingFigures,
  type LandingId,
  type LandingWord,
  type WordTaken,
} from '@omne-harness/workspace-contract'
import { landingDueMs, type LandingRecord } from '../copy-txn.ts'
import type { CopyClosing } from './closing.ts'
import { lineOf, type CopyDeps } from './dependencies.ts'
import type { Landed } from './landed.ts'
import { committed, kept, readIn } from './trouble.ts'

const FORGOTTEN_AT_ONCE = 100

/** What it was sent back for since the landing before that one, or before now. */
function sentBackFor(
  marks: readonly CopyMark[],
  landing: LandingId | null,
): LandingFigures['sentBackFor'] {
  const at = marks.findIndex(mark => mark.kind === 'landed' && mark.landing === landing)
  const before = at === -1 ? marks : marks.slice(0, at)
  const since = before.slice(before.findLastIndex(({ kind }) => kind === 'landed') + 1)
  const why = since.flatMap(mark => (mark.kind === 'sent-back' ? [mark.why] : []))
  return Object.fromEntries(
    [...Map.groupBy(why, each => each)].map(([kind, all]) => [kind, all.length]),
  )
}

const figuresOf = (record: LandingRecord): LandingFigures['written'] => ({
  queuedMs: Math.max(0, (record.spent?.turnAtMs ?? record.askedAtMs) - record.askedAtMs),
  takingInMs: record.spent?.takingInMs ?? 0,
  checkingMs: record.spent?.checkingMs ?? 0,
  files: record.files.count,
  rounds: record.rounds.length,
  checked: record.checked.kind,
  untilRecordedMs: Math.max(0, record.recordedAtMs - record.askedAtMs),
  writingMs: Math.max(0, record.endedAtMs - record.recordedAtMs),
})

/** What the one process that does the landings asks for, beside the landings themselves. */
export function createUpkeep(
  deps: Pick<CopyDeps, 'store' | 'copies' | 'now' | 'diagnose'>,
  parts: Readonly<{
    landings: CopyLandings
    closing: Pick<CopyClosing, 'tidy'>
    landed: Pick<Landed<never>, 'toldOf'>
  }>,
): CopyUpkeep {
  const { store, copies, now } = deps

  const settle = async (telling: string, taken: WordTaken): Promise<void> =>
    void committed(await store.onCopies('word-taken', { telling, taken }))

  return {
    ...parts.landings,
    tidy: parts.closing.tidy,

    async attemptAt(source) {
      const { standing } = readIn(await store.sourceAt(source))
      if (standing === null) return null
      const acting = actingIn(standing.queue)
      const ask = standing.asks.find(({ copy }) =>
        acting === null
          ? aheadOf(standing.queue, copy) === 0
          : acting.kind === 'landing' && acting.copy === copy,
      )
      if (ask === undefined || ask.pass === null) return null
      const record = readIn(await store.copy(ask.copy))
      if (record?.state.kind !== 'landing' || record.state.isRecorded) return null
      const { tenant, line } = record.origin
      return { tenant, line }
    },

    async forget() {
      const over = readIn(await store.keptOver(now(), FORGOTTEN_AT_ONCE))
      const isMore = Math.max(over.landings.length, over.copies.length) >= FORGOTTEN_AT_ONCE
      if (over.landings.length + over.copies.length === 0) return { nextMs: over.nextMs }
      const touched = new Set<string>()
      for (const { copy, workspace } of over.copies) {
        for (const line of [lineOf.copy(copy), lineOf.steps(copy), lineOf.early(copy)])
          kept(await copies.checkpointsOf(workspace).release(line))
        touched.add(workspace)
      }
      for (const { landing, isLetGo, workspace } of over.landings) {
        if (isLetGo === true) continue
        kept(await copies.checkpointsOf(workspace).release(lineOf.landed(landing)))
        touched.add(workspace)
      }
      const landings = over.landings.map(({ landing }) => landing)
      const gone = over.copies.map(({ copy }) => copy)
      committed(await store.onCopies('let-go', { landings, copies: gone, atMs: now() }))
      for (const workspace of touched) {
        const reclaimed = await copies.checkpointsOf(workspace).reclaim()
        if (reclaimed.kind !== 'reclaimed')
          deps.diagnose(`what nobody holds in ${workspace} is still there: ${reclaimed.kind}`)
      }
      if (isMore) return { nextMs: 0 }
      const soonest = over.landings
        .filter(({ isLetGo }) => isLetGo !== true)
        .map(each => landingDueMs({ ...each, isLetGo: true }))
      const next = [...soonest, ...(over.nextMs === null ? [] : [over.nextMs])]
      return { nextMs: next.length === 0 ? null : Math.min(...next) }
    },

    async words(limit) {
      const words: LandingWord[] = []
      for (const { telling, tenant, landing, line, askedBy, to, what, sinceMs } of readIn(
        await store.tellingsOwed(limit),
      )) {
        const record = readIn(await store.landing(landing))
        if (record === null) {
          await settle(telling, { kind: 'nobody' })
          continue
        }
        words.push({
          telling,
          workspace: record.workspace,
          tenant,
          line,
          askedBy,
          to,
          what,
          landing: await parts.landed.toldOf(record, tenant),
          sinceMs,
        })
      }
      return words
    },

    async wordGoing(telling, line) {
      return committed(await store.onCopies('word-going', { telling, line })).kind === 'going'
    },

    wordTaken: settle,

    async figuresOf(copy, landing) {
      const record = readIn(await store.copy(copy))
      if (record === null) return null
      const { tenant, source } = record.origin
      const landed = landing === null ? null : readIn(await store.landing(landing))
      const { standing } = readIn(await store.sourceAt(source))
      const turn = standing?.queue.turns.find(each => each.copy === copy)
      return {
        tenant,
        timesSentBack: landed?.timesSentBack ?? turn?.timesSentBack ?? 0,
        sentBackFor: sentBackFor(record.more.marks, landing),
        written: landed === null ? null : figuresOf(landed),
      }
    },
  }
}
