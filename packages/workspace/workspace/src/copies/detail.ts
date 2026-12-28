import {
  because,
  actingIn,
  aheadOf,
  turnOf,
  type Checkpoints,
  type CheckpointId,
  type CopyDetail,
  type CopyPlace,
  type CopyStage,
  type CopyWhy,
  type LandingStop,
  type LandingId,
  type Piece,
  type RelativePath,
  type Rework,
  type Relation,
} from '@omne-harness/workspace-contract'
import type { LineSpan } from '@omne-harness/line-changes'
import type { CopyRecord, SourceStanding } from '../copy-txn.ts'
import type { WorkspaceStore } from '../store.ts'
import { kept, readIn } from './trouble.ts'
import { maySteer } from '../transactions/copies.ts'
import { putOffIn, viewOf } from './view.ts'

const LINES_TOLD = 20
const MOST_BYTES = 4 * 1024 * 1024

export function pieceOf(lines: readonly string[], { start, count }: LineSpan): Piece {
  const all = lines.slice(start, start + count)
  return {
    line: start + 1,
    lines: all.slice(0, LINES_TOLD),
    more: Math.max(0, all.length - LINES_TOLD),
  }
}

/** Null: no such file is in it, or none that has lines. */
export async function linesAt(
  checkpoints: Pick<Checkpoints, 'read'>,
  at: CheckpointId,
  path: RelativePath,
): Promise<readonly string[] | null> {
  const read = kept(await checkpoints.read(at, path, MOST_BYTES))
  if (read.kind === 'absent') return []
  if (read.kind !== 'file' || read.bytes.includes(0)) return null
  return new TextDecoder().decode(read.bytes).split('\n')
}

const REWORK: ReadonlySet<CopyWhy['kind']> = new Set<Rework['kind']>([
  'clashing',
  'markers-left',
  'brought-in',
  'check-failed',
  'unchecked',
  'settings-unreadable',
  'still-changing',
])
const isRework = (why: CopyWhy | null): why is Rework => why !== null && REWORK.has(why.kind)
const isStop = (why: CopyWhy | null): why is LandingStop =>
  why !== null &&
  !isRework(why) &&
  why.kind !== 'discarded' &&
  why.kind !== 'all-landed' &&
  why.kind !== 'not-built'
const UNKNOWN: LandingStop = { kind: 'unsupported', reason: because('not-on-record') }

export function stageOf(record: CopyRecord, standing: SourceStanding | null): CopyStage {
  const { copy, state, why } = record
  const notYet = putOffIn(record)
  const turn = standing === null ? undefined : turnOf(standing.queue, copy)
  switch (state.kind) {
    case 'building':
      return { kind: 'building' }
    case 'open':
      return { kind: 'open', why: isStop(why) ? why : null, notYet }
    case 'unfinished':
      return { kind: 'unfinished', why: isStop(why) ? why : UNKNOWN }
    case 'closed':
      return {
        kind: 'closed',
        why: why ?? { kind: 'discarded' },
        keptUntilMs: state.keptUntilMs,
      }
    case 'rework': {
      const { isPartly } = state
      if (notYet !== null) return { kind: 'open', why: null, notYet }
      if (!isRework(why)) return { kind: 'unfinished', why: isStop(why) ? why : UNKNOWN }
      return { kind: 'rework', why, timesSentBack: turn?.timesSentBack ?? 0, isPartly }
    }
    case 'landing': {
      if (state.isRecorded) return { kind: 'writing' }
      const acting = standing === null ? null : actingIn(standing.queue)
      if (standing === null || acting?.kind !== 'landing' || acting.copy !== copy)
        return { kind: 'waiting', ahead: standing === null ? 0 : aheadOf(standing.queue, copy) }
      const check = standing.asks.find(ask => ask.copy === copy)?.check
      return check != null && check.end === null
        ? { kind: 'checking', command: check.command, sinceMs: check.askedAtMs }
        : { kind: 'taking-in' }
    }
  }
}

/** The copies as whoever draws them needs them: by the records alone, so it is cheap to ask again. */
export function createDetails(store: Pick<WorkspaceStore, 'sourceAt' | 'landing' | 'copy'>) {
  async function isOut(landing: LandingId): Promise<boolean> {
    return readIn(await store.landing(landing))?.now?.isOut === true
  }

  return async (
    records: readonly CopyRecord[],
    { tenant, relation }: Readonly<{ tenant: string; relation: Relation | null }>,
  ): Promise<readonly CopyDetail[]> => {
    const standings = new Map<string, SourceStanding | null>()
    for (const { origin } of records)
      if (!standings.has(origin.source))
        standings.set(origin.source, readIn(await store.sourceAt(origin.source)).standing)
    return Promise.all(
      records.map(async record => {
        const { origin, more, why } = record
        const last = more.marks.findLast(({ kind }) => kind === 'landed')
        const took = more.marks.findLast(({ kind }) => kind === 'took')
        return {
          ...viewOf(record),
          tenant: origin.tenant,
          isOwn: origin.tenant === tenant,
          mayDiscard: maySteer(relation, record, tenant),
          startedAtMs: more.startedAtMs,
          stage: stageOf(record, standings.get(origin.source) ?? null),
          broughtBy: why?.kind === 'brought-in' ? why.by : took?.kind === 'took' ? took.by : [],
          marks: more.marks,
          landed:
            last?.kind === 'landed'
              ? { landing: last.landing, isOut: await isOut(last.landing) }
              : null,
        }
      }),
    )
  }
}

/** Of the copy of another tenant only where it is, and how many lines. */
const withoutText = ({ line, lines, more }: Piece): Piece => ({
  line,
  lines: [],
  more: lines.length + more,
})

/** Where a copy that was sent back clashes, with both sides as they were before they met in it. */
export async function placesOfClash(
  { more, state }: CopyRecord,
  checkpoints: Pick<Checkpoints, 'read'>,
  isOwn: boolean,
): Promise<readonly CopyPlace[]> {
  const { clash } = more
  if (clash === null || state.kind === 'closed') return []
  const { clashes, own, source } = clash
  const places: CopyPlace[] = []
  const pieceAt = (lines: readonly string[], span: LineSpan) =>
    isOwn ? pieceOf(lines, span) : withoutText(pieceOf(lines, span))
  for (const { path, kind, lines, with: named, inCopy } of clashes) {
    const others = isOwn ? named : named.map(() => ({ kind: 'another-participant' as const }))
    const at = { path, kind, with: others, inCopy }
    const [mine, theirs] =
      lines === null || lines.length === 0
        ? [null, null]
        : await Promise.all([own, source].map(side => linesAt(checkpoints, side, path)))
    if (lines === null || lines.length === 0 || !mine || !theirs)
      places.push({ ...at, sides: null })
    else
      for (const { left, right } of lines)
        places.push({ ...at, sides: { own: pieceAt(mine, left), theirs: pieceAt(theirs, right) } })
  }
  return places
}
