import { reminderEntries } from './background-outcome.ts'
import { entries, invalid, originOf, rejected } from './decision-support.ts'
import { encodeEntry } from './entries.ts'
import type { ProducerFact } from './faces.ts'
import { admitDerivedOf, noTerms, type IntakeTerms } from './input-sources.ts'
import type { Decision } from './judgments.ts'
import { othersChangedInput } from './others-changed-input.ts'
import { isToldSince, toldFilesAfter, type FileMarked } from './told-files.ts'
import type { InInstance, TouchedFile } from './touched-files.ts'
import type { RoutedInput, WorkSnapshot } from './values.ts'

export type HeardPlace = InInstance & Readonly<{ position: number }>

export type ChangedBy =
  | Readonly<{ kind: 'person' }>
  | Readonly<{ kind: 'agent'; session: string | null; landedLine?: string }>
  | Readonly<{ kind: 'participant' }>
  | Readonly<{ kind: 'unknown' }>

/** `returned`: it was gone, and is there again. `version`: of the whole file after this change. `lines` as the file is now, after the first `start` of them; null where they cannot be told. */
export type HeardFile = Readonly<{
  path: string
  how: 'changed' | 'moved' | 'removed' | 'returned'
  from?: string
  version?: string
  lines: readonly Readonly<{ start: number; count: number }>[] | null
}>

/** What a line of work brought into the source is taken out again, or brought in again. `asked`: what came later hangs together with it, and it is still to be done by hand. `count`: of its files, of which the first are named. */
export type HeardLanding = Readonly<{
  landing: string
  name: string
  toward: 'out' | 'in'
  is: 'done' | 'asked'
  count: number
}>

/** One change of others as the session was told of it. `name` is the workspace, where several are attached. */
export type HeardChange = InInstance &
  Readonly<{
    id: string
    by: ChangedBy
    name: string | null
    files: readonly HeardFile[]
    landing?: HeardLanding
  }>

export type OthersChanges = Readonly<{
  /** The places it was asked from: the session is at these still, or nothing is told. */
  from: readonly HeardPlace[]
  heard: readonly HeardPlace[]
  marks: readonly FileMarked[]
  changes: readonly HeardChange[]
}>

type Fact = Extract<ProducerFact, { kind: 'others-changed' }>
type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

const keyOf = ({ workspace, instance }: InInstance) => JSON.stringify([workspace, instance])

export const heardPlaceOf = (
  { heardPlaces = [] }: Pick<WorkSnapshot, 'heardPlaces'>,
  at: InInstance,
): number | null => heardPlaces.find(place => keyOf(place) === keyOf(at))?.position ?? null

/** Only instances of files it still knows keep a place. */
export function heardPlacesAfter(
  before: readonly HeardPlace[],
  heard: readonly HeardPlace[],
  files: readonly TouchedFile[],
): readonly HeardPlace[] {
  const known = new Set(files.map(keyOf))
  const places = new Map([...before, ...heard].map(place => [keyOf(place), place]))
  return [...places.values()].filter(place => known.has(keyOf(place)))
}

export function applyOthersChanged(
  draft: { touchedFiles?: readonly TouchedFile[]; heardPlaces?: readonly HeardPlace[] },
  { heard, marks }: OthersChanges,
): void {
  const files = toldFilesAfter(draft.touchedFiles ?? [], marks)
  draft.touchedFiles = files
  draft.heardPlaces = heardPlacesAfter(draft.heardPlaces ?? [], heard, files)
}

export const OTHERS_CHANGED_EVIDENCE_OWNER = 'session-others-changed'

const isMoved = (snapshot: WorkSnapshot, { from, heard, marks }: OthersChanges): boolean =>
  isToldSince(snapshot.touchedFiles ?? [], marks) ||
  heard.some(place => {
    const at = heardPlaceOf(snapshot, place)
    return at !== (from.find(each => keyOf(each) === keyOf(place))?.position ?? null)
  })

/** The reminder, what was told and how far the session has heard go into the log in one commit. Only a session that works is told. */
export function decideOthersChanged(
  snapshot: WorkSnapshot,
  fact: Fact,
  terms: IntakeTerms | undefined,
): Decision {
  if (snapshot.lifecycle === 'archived') return rejected({ kind: 'archived' })
  if (snapshot.run.kind !== 'active') return invalid('fact', 'the session is not working')
  if (isMoved(snapshot, fact)) return rejected({ kind: 'changed', revision: snapshot.revision })
  const { from, heard, marks, changes, source, reminder } = fact
  const origin = originOf(source)
  const kept = encodeEntry(
    {
      kind: 'call.execution-fact',
      fact: { kind: fact.kind, source, from, heard, marks, changes, reminder: null },
    },
    origin,
  )
  if (reminder === null || changes.length === 0) return entries([kept])
  const admitted = admitDerivedOf(terms?.derived, 'others-changed', {})
  if (admitted === null) return rejected(noTerms('what others changed'))
  const input: Ordinary = {
    kind: 'ordinary',
    input: othersChangedInput(snapshot.session, fact),
    message: reminder,
    source: admitted.name,
    origin: source,
  }
  if (snapshot.pending.includes(input.input)) return invalid('fact', 'it was told already')
  return {
    kind: 'entries',
    entries: [
      ...reminderEntries(snapshot, input, admitted, origin, { othersChanged: changes }),
      kept,
    ],
    admitted: [input],
  }
}
