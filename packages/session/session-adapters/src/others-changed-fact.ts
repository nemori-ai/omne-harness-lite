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
    version: string | null
    stamp: ToldMark['stamp']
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
      return { kind: 'agent', session: kind === 'session' ? (session ?? null) : null }
    }
  }
}

export type Read = Readonly<{ at: InstancePlace; news: NewsOfInstance; after: number | null }>
export type Told = Read &
  Readonly<{ at: AttachedInstance; news: NewsOfInstance; after: number | null }>

function heardOf(told: readonly Told[], isSeveral: boolean): readonly HeardChange[] {
  return told.flatMap(({ at: { workspace, instance, name }, news }) =>
    news.changes.map(change => ({
      id: change.id,
      by: byOf(change.by),
      workspace,
      instance,
      name: isSeveral ? name : null,
      files: change.files.map(({ path, how, from, lines }) => ({
        path,
        how,
        ...(from === null ? {} : { from }),
        lines: lines === null ? null : lines.map(({ after }) => ({ ...after })),
      })),
    })),
  )
}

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
    marks: told.flatMap(({ at: { workspace, instance }, news }) =>
      news.found.map(({ path, version, stamp, isCompared }) => ({
        workspace,
        instance,
        path,
        atMs,
        version,
        stamp,
        isGone: stamp === null,
        isCompared,
      })),
    ),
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
