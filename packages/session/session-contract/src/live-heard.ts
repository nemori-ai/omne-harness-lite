import { noTerms, reminderEntries } from './background-outcome.ts'
import type { SessionCallRecord } from './call-values.ts'
import type { HistoryEntry, SessionFailure } from './faces.ts'
import type { InputId } from './identity.ts'
import { admitDerivedOf, type IntakeTerms } from './input-sources.ts'
import type { SessionEntriesInterpretation } from './interpretation-values.ts'
import type { EncodedEntry } from './judgments.ts'
import { digestOf } from './operations.ts'
import type { ProducerRef, RoutedInput, WorkSnapshot } from './values.ts'

/** The evidence owner of an input of a live call: where its words came from. It decides nothing. */
export const LIVE_CALL_EVIDENCE_OWNER = 'model-live-call'
const PREFIX = 'lv_'

type Heard = Extract<SessionEntriesInterpretation, { kind: 'live-heard' }>
type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
export type LiveStep =
  | Readonly<{ kind: 'entries'; entries: readonly EncodedEntry[]; admitted: readonly Ordinary[] }>
  | Readonly<{ kind: 'rejected'; failure: SessionFailure }>

export function liveInputId(producer: ProducerRef, at: string): InputId {
  return `${PREFIX}${digestOf({ producer, at })}` as InputId
}

export const isLiveInput = (input: string): boolean => input.startsWith(PREFIX)

const isLive = (record: SessionCallRecord): boolean =>
  record.registration.kind === 'associated' && record.registration.purpose === 'live'

export const isLiveCallOf = (record: SessionCallRecord, execution: string): boolean =>
  isLive(record) &&
  record.voided === undefined &&
  record.registration.kind === 'associated' &&
  record.registration.binding.consumer.work.startsWith(`${execution}/`)

/** One event, gap or end of a live call: one input of the live source, its words carried with the routing. */
export function decideLive(
  snapshot: WorkSnapshot,
  fact: Heard,
  origin: HistoryEntry['origin'],
  derived: IntakeTerms['derived'],
): LiveStep {
  const named = digestOf(fact.producer)
  const live = (snapshot.callRegistrations ?? []).some(
    record =>
      isLive(record) &&
      record.registration.kind === 'associated' &&
      digestOf(record.registration.binding.producer) === named,
  )
  if (!live)
    return {
      kind: 'rejected',
      failure: {
        kind: 'invalid',
        field: 'fact.producer',
        reason: 'not a live call of the session',
      },
    }
  const source = admitDerivedOf(derived, 'live-call', { wake: snapshot.run.kind === 'active' })
  if (source === null) return { kind: 'rejected', failure: noTerms('a live call') }
  const { producer, at } = fact
  const input: Ordinary = {
    kind: 'ordinary',
    input: liveInputId(producer, at),
    message: fact.reminder,
    source: source.name,
    origin: {
      owner: LIVE_CALL_EVIDENCE_OWNER,
      record: producer.call,
      revision: at,
      digest: `sha256:${digestOf({ producer, at, source: fact.source })}`,
    },
  }
  return {
    kind: 'entries',
    entries: reminderEntries(snapshot, input, source, origin, fact.said),
    admitted: [input],
  }
}
