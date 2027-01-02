import { judgeMessage, type Message, type SystemReminderMessage } from '@omne-harness/message'
import { encodeEntry } from './entries.ts'
import type { HistoryEntry } from './faces.ts'
import type { DurableEvidence, InputId, RunId } from './identity.ts'
import { untaken } from './input-leases.ts'
import { admitDerivedOf, type AdmittedSource, type IntakeTerms } from './input-sources.ts'
import type { EncodedEntry } from './judgments.ts'
import { loopSelection } from './loop-selection.ts'
import { deliveredProvenance } from './model-provenance.ts'
import { digestOf } from './operations.ts'
import { segmentOf } from './segment.ts'
import type { HandoffBaton, RoutedInput, RunTerminal, WorkSnapshot } from './values.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

const PREFIX = 'in_goes-on_'

/** The input that goes on with the work of a Run that handed off: Session writes it by itself. */
export const isGoesOnInput = (input: string): boolean => input.startsWith(PREFIX)

const GOES_ON =
  'The conversation before this point was handed on to you, and the handoff above tells it. Go on with the work from there; the person did not say anything new.'

const derived = (what: string, run: RunId): string => digestOf([what, run]).slice(0, 40)

function reminder(id: string, text: string, toHuman: boolean): SystemReminderMessage | null {
  const judged = judgeMessage({
    id: `msg_${id}`,
    role: 'system_reminder',
    blocks: [
      { kind: 'text', id: `blk_${id.slice(0, 32)}`, visibility: { toHuman, toModel: true }, text },
    ],
  })
  return 'ok' in judged && judged.ok.role === 'system_reminder' ? judged.ok : null
}

export const batonMessage = (run: RunId, baton: HandoffBaton): SystemReminderMessage | null =>
  reminder(derived('continuity-baton', run), baton.text, true)

function goesOnInput(run: RunId, origin: DurableEvidence, source: AdmittedSource): Ordinary {
  const id = derived('goes-on', run)
  const message = reminder(id, GOES_ON, false) as Message
  return {
    kind: 'ordinary',
    input: `${PREFIX}${id}` as InputId,
    message,
    origin,
    source: source.name,
  }
}

export type Changeover = Readonly<{ entries: readonly EncodedEntry[]; admitted: Ordinary | null }>
export const NO_SOURCE = 'no-source'
export const NO_CHANGEOVER: Changeover = Object.freeze({ entries: [], admitted: null })

type GoesOn = Readonly<{
  input: InputId
  admitted: Readonly<{ input: Ordinary; source: AdmittedSource }> | null
}>

/** How the Run closes: whether its unit was paused, and the terms the input of the next session is admitted on. */
export type Closing = Readonly<{ paused: boolean; terms: IntakeTerms['derived'] }>

/** What the next session goes on with: nothing after a stop, and nothing after a paused unit where nobody is there to go on. */
function goesOnWith(
  snapshot: WorkSnapshot,
  { run, outcome }: RunTerminal,
  source: DurableEvidence,
  { paused, terms }: Closing,
): GoesOn | typeof NO_SOURCE | null {
  const { goingOn, attendance } = snapshot
  if (outcome !== 'handed-off' || (paused && attendance === 'unattended')) return null
  // A Run that never took the input it went on with leaves it waiting: that one goes on again.
  if (goingOn !== undefined && untaken(snapshot).includes(goingOn.input))
    return { input: goingOn.input, admitted: null }
  const from = admitDerivedOf(terms, 'goes-on', {})
  if (from === null) return NO_SOURCE
  const input = goesOnInput(run, source, from)
  return { input: input.input, admitted: { input, source: from } }
}

export function changeover(
  snapshot: WorkSnapshot,
  terminal: RunTerminal,
  source: DurableEvidence,
  closing: Closing,
): Changeover | typeof NO_SOURCE {
  const { run, handedOff } = snapshot
  if (run.kind !== 'active' || handedOff?.run !== run.run) return NO_CHANGEOVER
  const message = batonMessage(run.run, handedOff.baton)
  if (message === null) throw new TypeError('a saved handoff has no message')
  const goes = goesOnWith(snapshot, terminal, source, closing)
  if (goes === NO_SOURCE) return NO_SOURCE
  const origin: HistoryEntry['origin'] = { owner: 'session', via: 'direct', source }
  const said = (message: Message, provenance = deliveredProvenance(message)) =>
    encodeEntry(
      {
        kind: 'message.system_reminder',
        provenance,
        message,
        source,
        admission: null,
        consumption: null,
        participation: null,
      },
      origin,
    )
  // The baton stands before the message of the input: an entry right before `intake.routed` is a record of that input only.
  const opened = encodeEntry(
    {
      kind: 'session.opened',
      ordinal: segmentOf(snapshot) + 1,
      after: run.run,
      goesOn:
        goes === null ? null : { input: goes.input, loop: run.loop ?? loopSelection(snapshot) },
      ...(closing.paused && goes !== null ? { waits: true as const } : {}),
    },
    origin,
  )
  const admitted = goes?.admitted ?? null
  if (admitted === null) return { entries: [opened, said(message)], admitted }
  const { input } = admitted
  const routed = encodeEntry(
    {
      kind: 'intake.routed',
      input: input.input,
      destination: 'next-run',
      run: null,
      origin: source,
      source: admitted.source,
    },
    origin,
  )
  return { entries: [opened, said(message), said(input.message, []), routed], admitted: input }
}
