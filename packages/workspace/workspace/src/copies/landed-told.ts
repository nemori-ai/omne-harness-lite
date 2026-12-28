import { lineChanges } from '@omne-harness/line-changes'
import {
  actingIn,
  type CheckpointId,
  type ClashMet,
  type LandedThere,
  type LandingRead,
  type LandingStanding,
  type LandingTold,
  type Piece,
} from '@omne-harness/workspace-contract'
import type { LandingRecord, SourceStanding } from '../copy-txn.ts'
import { takenOut } from '../landing/taken-out.ts'
import { lineOf, type CopiesDependencies } from './dependencies.ts'
import { linesAt, pieceOf } from './detail.ts'
import { readIn } from './trouble.ts'

const NOTHING_THERE: Piece = { line: 1, lines: [], more: 0 }

type Reading = Pick<CopiesDependencies<unknown>, 'store' | 'copies' | 'now'>
type CopyStore = Reading['store']
/** `governs`: the workspace is theirs to govern. */
export type Asker = Readonly<{ tenant: string; governs: boolean }>

/** Whose work has the place, and is written to its end first. */
async function waitsFor(
  store: CopyStore,
  { queue, asks }: SourceStanding,
  tenant: string,
): Promise<LandedThere | null> {
  const acting = actingIn(queue)
  if (acting?.kind !== 'landing' || queue.place?.isRecorded !== true) return null
  const copy = readIn(await store.copy(acting.copy))
  const ask = asks.find(each => each.copy === acting.copy)
  if (copy === null || ask === undefined) return null
  return copy.origin.tenant === tenant
    ? { kind: 'named', landing: ask.landing, name: copy.origin.name }
    : { kind: 'another-participant' }
}

async function standingTold(
  { store, now }: Reading,
  record: LandingRecord,
  source: SourceStanding | null,
  tenant: string,
): Promise<LandingStanding> {
  const { landing, tangle, now: latest, couldNot, isLetGo } = record
  const going = source?.undoings.find(({ root }) => root === landing)
  if (source !== null && going !== undefined)
    return {
      kind: 'going',
      toward: going.toward,
      waitsFor: await waitsFor(store, source, tenant),
    }
  if (tangle !== null) {
    const { toward, places, why, moved, sorting, isUnseen, with: others } = tangle
    const unseen = isUnseen === true ? { isUnseen } : {}
    return { kind: 'entangled', toward, with: others, places, why, moved, ...unseen, sorting }
  }
  const kept = latest?.keptUntilMs ?? record.keptUntilMs
  const isKept = kept > now() && (latest !== null || isLetGo !== true)
  const untilMs = isKept ? kept : null
  return latest?.isOut === true
    ? {
        kind: 'out',
        atMs: latest.atMs,
        untilMs,
        couldNot,
        ...(latest.notThere !== undefined && { notThere: latest.notThere }),
      }
    : { kind: 'in', untilMs, couldNot }
}

export async function told(
  reading: Reading,
  record: LandingRecord,
  source: SourceStanding | null,
  { tenant, governs }: Asker,
): Promise<LandingTold> {
  const { landing, position, endedAtMs: atMs, files, isPartly, checked } = record
  const standing = await standingTold(reading, record, source, tenant)
  const all = { landing, source: record.source, position, atMs, files, isPartly, standing }
  if (record.tenant !== tenant)
    return { kind: 'another-participant', ...all, checked: checked.kind, mayUndo: governs }
  const { copy, line, name, about, commits, putAside: aside } = record
  return { kind: 'own', ...all, copy, line, name, about, checked, commits, aside }
}

/** The one side is as the source was once all was in; the other is that without what this landing brought. */
export async function sidesOf(
  { copies }: Pick<Reading, 'copies'>,
  { landing, workspace, rounds }: LandingRecord,
): Promise<Readonly<{ before: CheckpointId; after: CheckpointId }> | null> {
  const last = rounds.at(-1)
  if (last === undefined) return null
  const checkpoints = copies.checkpointsOf(workspace)
  const { into } = await takenOut({ checkpoints, line: lineOf.landed(landing) }, last.after, rounds)
  return { before: into, after: last.after }
}

/** What was written where it clashed: the changed lines nearest to there, or the other side's where nothing else is. */
export async function settledAt(
  { copies }: Pick<Reading, 'copies'>,
  { path, lines, with: others }: ClashMet,
  record: LandingRecord,
  { before, after }: Readonly<{ before: CheckpointId; after: CheckpointId }>,
): Promise<LandingRead['settled'][number]> {
  const checkpoints = copies.checkpointsOf(record.workspace)
  const [was, is] = await Promise.all([before, after].map(at => linesAt(checkpoints, at, path)))
  const all = { path, with: others }
  if (!was || !is) return { ...all, now: NOTHING_THERE }
  const at = lines?.[0]?.right ?? { start: 0, count: is.length }
  const { places } = lineChanges(was.join('\n'), is.join('\n'))
  const nearest = places.toSorted(
    (one, other) => Math.abs(one.before.start - at.start) - Math.abs(other.before.start - at.start),
  )[0]
  return { ...all, now: pieceOf(is, nearest?.after ?? at) }
}
