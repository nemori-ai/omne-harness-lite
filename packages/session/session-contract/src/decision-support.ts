import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { Adoption, DurableEvidence, RunId, SessionOperationId } from './identity.ts'
import type {
  AdoptionNote,
  BoundedClose,
  WorkSnapshot,
  ResidentAdoption,
  RunEnd,
  RunTerminal,
} from './values.ts'
import type { HistoryEntry, SessionFailure, StartAdoption } from './faces.ts'
import type { Message } from '@omne-harness/message'
import { encodeEntry } from './entries.ts'
import { completeEvidence } from './identity.ts'
import { deriveDriveOperation, digestOf } from './operations.ts'
import type { Decision, EncodedEntry } from './judgments.ts'
import { endsWithTheRequestHeld } from './compaction-input.ts'
import { closingEntries } from './run-closure.ts'
import { pendingAfterTerminal } from './input-leases.ts'
import { changeover, NO_SOURCE, type Changeover } from './changeover.ts'
import { noTerms, type IntakeTerms } from './input-sources.ts'
import { handsOff } from './segment.ts'

type Origin = HistoryEntry['origin']

export function sessionOrigin(source: DurableEvidence, via: Origin['via'] = 'direct'): Origin {
  return { owner: 'session', via, source }
}

export const rejected = (failure: SessionFailure): Decision => ({ kind: 'rejected', failure })
export const invalid = (field: string, reason: string): Decision =>
  rejected({ kind: 'invalid', field, reason })
export const entries = (values: readonly EncodedEntry[]): Decision => ({
  kind: 'entries',
  entries: values,
})
export const sourceOf = (operation: SessionOperationId, what: string): DurableEvidence => ({
  owner: '@omne-harness/session-contract',
  record: `${operation}/${what}`,
  revision: '1',
  digest: `sha256:${digestOf({ operation, what })}`,
})
export function withChangeover(
  values: readonly EncodedEntry[],
  next: Changeover | typeof NO_SOURCE,
): Decision {
  if (next === NO_SOURCE) return rejected(noTerms('what goes on with the work'))
  const { admitted } = next
  return {
    kind: 'entries',
    entries: [...values, ...next.entries],
    ...(admitted === null ? {} : { admitted: [admitted] }),
  }
}
const CONTROL = 'control'
export const controlSource = (operation: SessionOperationId): DurableEvidence =>
  sourceOf(operation, CONTROL)

// A control writes the terminal of the Run it cancels with its own source as the evidence: the terminal names its control.
function cancellingControlOf(terminal: RunTerminal): SessionOperationId | null {
  if (terminal.outcome !== 'cancelled') return null
  const operation = terminal.evidence.record.slice(0, -`/${CONTROL}`.length) as SessionOperationId
  return digestOf(terminal.evidence) === digestOf(controlSource(operation)) ? operation : null
}

/** The drive operation under which the Agent of `execution` was told of the control that ended this Run as cancelled; null for any other terminal. */
export function cancellationDriveOf(terminal: RunTerminal, execution: string): string | null {
  const control = cancellingControlOf(terminal)
  return control === null ? null : deriveDriveOperation({ kind: 'control', execution, control })
}

export function runCancelledBy(
  snapshot: WorkSnapshot,
  operation: SessionOperationId,
): RunId | null {
  if (snapshot.run.kind !== 'terminal') return null
  const { terminal } = snapshot.run
  return cancellingControlOf(terminal) === operation ? terminal.run : null
}

/** The text of the tenant an input sent through the entry belongs to: the entry minted it. */
export function tenantTextOf(tenant: TenantId): string {
  const text = tenantCodec.encode(tenant)
  if (!text.ok) throw new TypeError('an input sent through the entry belongs to a minted tenant')
  return text.value
}

export const originOf = (source: DurableEvidence): HistoryEntry['origin'] => ({
  owner: 'session',
  via: 'direct',
  source,
})
function segmentEntries(
  snapshot: Pick<WorkSnapshot, 'segments'> | null,
  segments: NonNullable<ResidentAdoption['segments']>,
  source: DurableEvidence,
): Decision {
  const known = new Map((snapshot?.segments ?? []).map(segment => [segment.key, segment.text]))
  const keys = new Set<string>()
  const out: EncodedEntry[] = []
  for (const segment of segments) {
    if (!segment.key || !segment.text || keys.has(segment.key))
      return invalid('residentAdoption.segments', 'empty or duplicate segment')
    if (!segment.sources.every(item => item.category && item.name && item.digest))
      return invalid('residentAdoption.segments', 'incomplete segment source')
    keys.add(segment.key)
    const prior = known.get(segment.key)
    if (prior === segment.text) continue
    if (prior !== undefined && !segment.text.startsWith(prior))
      return invalid(
        'residentAdoption.segments',
        'a new revision of a resident segment must begin with the previous text',
      )
    out.push(encodeEntry({ kind: 'session.prompt-segment-admitted', segment }, originOf(source)))
  }
  return entries(out)
}

export function residentEntries(
  snapshot: Pick<WorkSnapshot, 'residents' | 'segments'> | null,
  material: ResidentAdoption | undefined,
  source: DurableEvidence,
): Decision {
  if (material === undefined) return entries([])
  const segments = segmentEntries(snapshot, material.segments ?? [], source)
  if (segments.kind !== 'entries') return segments
  const known = new Map(
    (snapshot?.residents ?? []).map(resident => [resident.capability, resident]),
  )
  const keys = new Set<string>()
  for (const pair of material.keys) {
    if (!pair.capability || !pair.key || keys.has(pair.capability))
      return invalid('residentAdoption.keys', 'empty or duplicate capability/key')
    keys.add(pair.capability)
  }
  const out: EncodedEntry[] = []
  for (const resident of material.residents) {
    if (!resident.capability || !resident.version || !completeEvidence(resident.admitted))
      return invalid('residentAdoption.residents', 'incomplete resident')
    const prior = known.get(resident.capability)
    if (prior !== undefined) {
      if (digestOf(prior.shape) !== digestOf(resident.shape))
        return invalid(
          'residentAdoption.residents',
          'resident shape changed; Tool must provide a freeze verdict',
        )
    } else {
      known.set(resident.capability, resident)
      out.push(encodeEntry({ kind: 'session.tool-resident-admitted', resident }, originOf(source)))
    }
  }
  const keyed = new Set(
    [...known.values()].filter(item => item.definition === undefined).map(item => item.capability),
  )
  if (
    [...keyed].some(capability => !keys.has(capability)) ||
    [...keys].some(capability => !keyed.has(capability))
  )
    return invalid('residentAdoption.keys', 'keys must cover the complete resident capability set')
  return entries([...out, ...segments.entries])
}

export function adoptionEntries(
  snapshot: WorkSnapshot,
  given: StartAdoption | undefined,
  candidate: Adoption,
  current: Adoption,
  source: DurableEvidence,
): Decision {
  const anew = snapshot.adoptsAnew === true
  const material = given ?? (anew ? standing(snapshot) : undefined)
  if (material?.verdict !== undefined)
    return rejected({ kind: 'frozen', verdict: material.verdict })
  const residents = residentEntries(anew ? null : snapshot, material, source)
  if (residents.kind !== 'entries') return residents
  if (digestOf(candidate) === digestOf(current) && material === undefined) return residents
  const notice = material?.notice
  if (notice !== undefined && notice.role !== 'system_reminder')
    return invalid('residentAdoption.notice', 'not a system reminder')
  const keys = material === undefined ? {} : { residentKeys: material.keys }
  return entries([
    ...residents.entries,
    ...noticed(snapshot, residents.entries, notice, source),
    encodeEntry({ kind: 'session.adoption', adopted: candidate, ...keys }, originOf(source)),
  ])
}

function standing({
  residents,
  residentKeys: keys = [],
  segments = [],
}: WorkSnapshot): StartAdoption {
  return { keys, residents, segments }
}

/** The notice of an adoption, written where it admits a resident into a session that continues the layers of a request. */
function noticed(
  snapshot: WorkSnapshot,
  admitted: readonly EncodedEntry[],
  notice: Message | undefined,
  source: DurableEvidence,
): readonly EncodedEntry[] {
  const admits = admitted.some(entry => entry.kind === 'session.tool-resident-admitted')
  return notice !== undefined && admits && continuesLayers(snapshot)
    ? [noticeEntry(notice, source)]
    : []
}

// A session that ran continues the layers of its last request; a forked one, before its first run, those of its source.
// Any other has fixed no request before its first run, and neither has one that follows another: that run declares every tool it keeps.
const continuesLayers = (snapshot: WorkSnapshot): boolean =>
  snapshot.adoptsAnew !== true &&
  (snapshot.run.kind !== 'none' || snapshot.creation.fork !== undefined)

function noticeEntry(message: Message, source: DurableEvidence): EncodedEntry {
  return encodeEntry(
    {
      kind: 'message.system_reminder',
      message,
      source: { ...source, digest: `sha256:${digestOf(message)}` },
      admission: null,
      consumption: null,
      participation: null,
    },
    originOf(source),
  )
}

export function adoptionNoted(note: AdoptionNote | undefined, source: DurableEvidence): Decision {
  if (note === undefined) return entries([])
  if (note.reason.length === 0) return invalid('note', 'no reason')
  return entries([encodeEntry({ kind: 'session.adoption-noted', note }, originOf(source))])
}

type Interpreted = Readonly<{
  sequence: string | null
  cause: DurableEvidence | null
  disposition: DurableEvidence | null
  end: RunEnd | null
  bounded?: BoundedClose
}>

const releaseReason = ({ outcome }: RunTerminal, bounded: BoundedClose | undefined) => {
  if (outcome === 'cancelled') return 'cancelled'
  return bounded === undefined ? 'ended' : 'bounded'
}

const NOTHING = {
  calledFor: 'requested',
  ending: 'nothing-to-compact',
  reason: 'the session has nothing a model reads yet',
} as const

export function endRun(
  snapshot: WorkSnapshot,
  asked: RunTerminal,
  source: DurableEvidence,
  { sequence, cause, disposition, end, bounded }: Interpreted,
  terms: IntakeTerms['derived'],
): Readonly<{ entries: readonly EncodedEntry[]; next: Changeover | typeof NO_SOURCE }> {
  const terminal: RunTerminal =
    handsOff(snapshot) && asked.outcome !== 'cancelled'
      ? { ...asked, outcome: 'handed-off' }
      : asked
  const out: EncodedEntry[] = closingEntries(snapshot, terminal, source, originOf(source))
  if (snapshot.run.kind === 'active' && snapshot.run.advance !== null)
    out.push(
      encodeEntry(
        {
          kind: 'run.attempt-released',
          run: snapshot.run.run,
          attempt: snapshot.run.advance.attempt,
          reason: releaseReason(terminal, bounded),
        },
        originOf(source),
      ),
    )
  if (terminal.outcome === 'completed' && endsWithTheRequestHeld(snapshot))
    out.push(encodeEntry({ kind: 'session.compaction-ended', ended: NOTHING }, originOf(source)))
  out.push(
    encodeEntry(
      {
        kind: 'run.terminal',
        terminal,
        sequence,
        cause,
        disposition,
        bounded: bounded ?? null,
        end,
      },
      originOf(source),
    ),
  )
  const initial = snapshot.run.kind === 'active' ? snapshot.run.initial : []
  const remaining = pendingAfterTerminal(snapshot, initial, terminal.outcome)
  if (snapshot.frozen !== null && remaining.length > 0)
    out.push(encodeEntry({ kind: 'intake.released', inputs: remaining }, originOf(source)))
  const paused = bounded?.kind === 'unit-paused'
  return { entries: out, next: changeover(snapshot, terminal, source, { paused, terms }) }
}
