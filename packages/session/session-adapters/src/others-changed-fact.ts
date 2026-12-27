import { createHash } from 'node:crypto'
import {
  othersChangedInput,
  OTHERS_CHANGED_EVIDENCE_OWNER,
  type HeardChange,
  type HeardPlace,
  type OthersChanges,
  type ProducerFact,
  type SessionId,
  type ToldMark,
} from '@omne-harness/session-contract'
import {
  newsReminder,
  type NewsAuthor,
  type NewsChange,
  type NewsHere,
} from './others-changed-words.ts'
import { canonical } from './testing/canonical.ts'

export type InstancePlace = Readonly<{ workspace: string; instance: string }>
export type AttachedInstance = InstancePlace & Readonly<{ name: string }>

export type NewsOfInstance = Readonly<{
  position: number
  changes: readonly NewsChange[]
  found: readonly Readonly<{
    path: string
    from: string | null
    version: string | null
    stamp: ToldMark['stamp']
    isGone: boolean
    isCompared: boolean
  }>[]
}>

export const keyOf = ({ workspace, instance }: InstancePlace) =>
  JSON.stringify([workspace, instance])

const byOf = (by: NewsAuthor): HeardChange['by'] => {
  switch (by.kind) {
    case 'another-participant':
      return { kind: 'participant' }
    case 'unknown':
      return { kind: 'unknown' }
    case 'named': {
      if (by.reference === 'person') return { kind: 'person' }
      const [kind, session] = by.reference.split(':', 2)
      return {
        kind: 'agent',
        session: kind === 'session' ? (session ?? null) : null,
        ...(by.isLandedLine === true && { landedLine: by.name }),
      }
    }
  }
}

export type Read = Readonly<{
  at: InstancePlace
  news: NewsOfInstance
  /** As they were asked about. */
  files: readonly Readonly<{ path: string; knownMs: number }>[]
  after: number | null
}>
export type Told = Read & Readonly<{ at: AttachedInstance }>

function heardOf(told: readonly Told[], isSeveral: boolean): readonly HeardChange[] {
  return told.flatMap(({ at: { workspace, instance, name }, news }) =>
    news.changes.map(change => ({
      id: change.id,
      by: byOf(change.by),
      workspace,
      instance,
      name: isSeveral ? name : null,
      files: change.files.map(({ path, how, from, version, lines }) => ({
        path,
        how,
        ...(from === null ? {} : { from }),
        ...(version === null ? {} : { version }),
        lines: lines === null ? null : lines.map(({ after }) => ({ ...after })),
      })),
    })),
  )
}

/** Later than the file was known before, whatever the clock says: what is told next follows this. */
const marksOf =
  (atMs: number) =>
  ({ at: { workspace, instance }, files, news }: Told): OthersChanges['marks'] =>
    news.found.map(({ path, from, version, stamp, isGone, isCompared }) => {
      const known = files.find(file => file.path === (from ?? path))
      return {
        workspace,
        instance,
        path,
        ...(from === null ? {} : { from }),
        atMs: known === undefined ? atMs : Math.max(atMs, known.knownMs + 1),
        askedMs: known?.knownMs ?? atMs,
        version,
        stamp,
        isGone,
        isCompared,
      }
    })

/** Everything told at once: the reminder, how far was read, and how each file was found. */
export function othersChangedFact(
  session: SessionId,
  told: readonly Told[],
  { isSeveral, atMs }: Readonly<{ isSeveral: boolean; atMs: number }>,
): Extract<ProducerFact, { kind: 'others-changed' }> {
  const places = (of: (one: Told) => number | null): readonly HeardPlace[] =>
    told.flatMap(one => {
      const position = of(one)
      const { workspace, instance } = one.at
      return position === null ? [] : [{ workspace, instance, position }]
    })
  const value: OthersChanges = {
    from: places(one => one.after),
    heard: places(one => one.news.position),
    marks: told.flatMap(marksOf(atMs)),
    changes: heardOf(told, isSeveral),
  }
  const digest = createHash('sha256').update(canonical(value)).digest('hex')
  const record = othersChangedInput(session, value)
  const here = told.map((one): NewsHere => ({
    name: isSeveral ? one.at.name : null,
    changes: one.news.changes,
  }))
  return {
    kind: 'others-changed',
    source: { owner: OTHERS_CHANGED_EVIDENCE_OWNER, record, revision: '1', digest },
    reminder: value.changes.length === 0 ? null : newsReminder(record, here),
    ...value,
  }
}
