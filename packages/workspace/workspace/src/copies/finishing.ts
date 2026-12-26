import {
  aheadOf,
  inLandingOrder,
  landingId,
  operationId,
  type CopyFinished,
  type CopyTerms,
  type FinishAsked,
  type LandingEnd,
  type LineFinished,
  type LineOfWork,
  type OperationId,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import type { CopyRecord, LandingTerms } from '../copy-txn.ts'
import { digestOf } from '../gate.ts'
import { lineOf, type CopyDeps } from './dependencies.ts'
import { marksLeft } from './marks-left.ts'
import type { Places } from './places.ts'
import { committed, Hindered, kept, readIn } from './trouble.ts'

const termsOf = (terms: CopyTerms): LandingTerms => {
  const { holdAfter, giveUpAfter, holdMs, checkMs, awayMs, keepLandingMs: keepMs } = terms
  return { holdAfter, giveUpAfter, holdMs, checkMs, awayMs, keepMs }
}

const ABOUT_LENGTH = 2_000

/** One attempt of the line is one of each of its copies. */
const passFor = (pass: OperationId, { copy }: CopyRecord) =>
  operationId(`pass-${digestOf([pass, copy])}`)!

type Looked = Readonly<{ hasChanges: boolean; marked: readonly RelativePath[] }>

/** Whoever does the landings looks at it again, and is the one who gives up once that is no use: so this one ends as well. */
const UNREAD: Looked = { hasChanges: true, marked: [] }

export function createFinishing(deps: CopyDeps, places: Places) {
  const { store, copies, now } = deps

  /** What is known of the attempt already; null: nothing. */
  async function known(record: CopyRecord, pass: OperationId): Promise<CopyFinished | null> {
    const { tenant, source } = record.origin
    const answered = readIn(await store.operation(tenant, pass))
    if (answered !== null) return { kind: 'ended', end: answered.value as LandingEnd }
    const { standing } = readIn(await store.sourceAt(source))
    const ask = standing?.asks.find(each => each.copy === record.copy && each.pass === pass)
    return standing == null || ask === undefined
      ? null
      : { kind: 'waiting', landing: ask.landing, ahead: aheadOf(standing.queue, record.copy) }
  }

  async function look(record: CopyRecord): Promise<Looked> {
    const { copy, workspace, origin } = record
    const found = await places.find(origin.tenant, workspace, copy)
    if (found.kind !== 'place') throw new Hindered('never', 'the copy is not there')
    const { root, as } = found.place
    const checkpoints = copies.checkpointsOf(workspace)
    const asked = { directory: root.root, as, line: lineOf.copy(copy), beside: origin.base }
    const { checkpoint } = kept(await checkpoints.record(asked))
    if (checkpoint === origin.base) return { hasChanges: false, marked: [] }
    const { changes } = kept(await checkpoints.compare(origin.base, checkpoint))
    const paths = changes.flatMap(change => (change.kind === 'removed' ? [] : [change.path]))
    const sides = { base: origin.base, now: checkpoint }
    return { hasChanges: true, marked: await marksLeft(checkpoints, sides, record.why, paths) }
  }

  async function finishOne(
    record: CopyRecord,
    asked: FinishAsked,
    terms: CopyTerms,
  ): Promise<CopyFinished> {
    const pass = passFor(asked.pass, record)
    const answered = await known(record, pass)
    if (answered !== null) return answered
    const { copy, origin } = record
    const { hasChanges, marked } = await look(record).catch((error: unknown) => {
      deps.diagnose(`${copy} asks to land unread: ${String(error)}`)
      return UNREAD
    })
    const answer = committed(
      await store.onCopies('ask-to-land', {
        ...asked,
        about: asked.about.slice(0, ABOUT_LENGTH),
        pass,
        tenant: origin.tenant,
        copy,
        landing: landingId(`landing-${digestOf([copy, pass]).slice(0, 32)}`)!,
        terms: termsOf(terms),
        hasChanges,
        hasMarkers: marked.length > 0,
        atMs: now(),
      }),
    )
    if (answer.kind === 'waiting') deps.landingAsked?.(origin.source)
    return answer.kind === 'refused' ? { ...answer, files: marked } : answer
  }

  const isDone = (finished: CopyFinished): boolean =>
    finished.kind === 'nothing-to-land' ||
    (finished.kind === 'ended' && finished.end.kind === 'landed')

  const copiesOf = async (tenant: string, line: LineOfWork) =>
    readIn(await store.copiesFor(tenant, line)).filter(
      ({ state }) => state.kind !== 'closed' && state.kind !== 'building',
    )

  return {
    /** Always in the same order, so that of two lines with the same sources neither waits for the other. */
    async finish(
      tenant: string,
      line: LineOfWork,
      asked: FinishAsked,
      terms: CopyTerms,
    ): Promise<LineFinished> {
      const mine = await copiesOf(tenant, line)
      const done: LineFinished['copies'][number][] = []
      for (const source of inLandingOrder(mine.map(({ origin }) => origin.source)))
        for (const record of mine.filter(({ origin }) => origin.source === source)) {
          const finished = await finishOne(record, asked, terms)
          done.push({ copy: record.copy, source, finished })
          if (!isDone(finished))
            return { kind: 'asked', copies: done, isOver: finished.kind !== 'waiting' }
        }
      return { kind: 'asked', copies: done, isOver: true }
    },

    async callAway(tenant: string, line: LineOfWork, pass: OperationId | null): Promise<void> {
      for (const record of await copiesOf(tenant, line)) {
        const { copy, origin } = record
        const { standing } = readIn(await store.sourceAt(origin.source))
        const ask = standing?.asks.find(each => each.copy === copy)
        if (ask?.pass == null || (pass !== null && ask.pass !== passFor(pass, record))) continue
        committed(await store.onCopies('call-away', { tenant, copy, pass: ask.pass, atMs: now() }))
        deps.landingAsked?.(origin.source)
      }
    },
  }
}
