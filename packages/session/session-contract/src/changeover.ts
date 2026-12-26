import { judgeMessage, type Message, type SystemReminderMessage } from '@omne-harness/message'
import { encodeEntry } from './entries.ts'
import type { HistoryEntry } from './faces.ts'
import type { DurableEvidence, InputId, RunId } from './identity.ts'
import { inputSourceName, type AdmittedSource } from './input-sources.ts'
import type { EncodedEntry } from './judgments.ts'
import { loopSelection } from './loop-selection.ts'
import { deliveredProvenance } from './model-provenance.ts'
import { digestOf } from './operations.ts'
import { segmentOf } from './segment.ts'
import type { HandoffBaton, RoutedInput, RunTerminal, WorkSnapshot } from './values.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

/** The source of the input that goes on with the work. Session writes it by itself, so its terms are fixed here. */
export const GOES_ON_SOURCE: AdmittedSource = Object.freeze({
  name: inputSourceName('session.goes-on'),
  label: 'Work that goes on',
  role: 'system_reminder',
  wakes: true,
  entry: 'trusted',
  countsTowardCapacity: false,
})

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

/** The first message of a session that follows another; null for a baton that makes none. */
export const batonMessage = (run: RunId, baton: HandoffBaton): SystemReminderMessage | null =>
  reminder(derived('continuity-baton', run), baton.text, true)

function goesOnInput(run: RunId, origin: DurableEvidence): Ordinary {
  const id = derived('goes-on', run)
  return {
    kind: 'ordinary',
    input: `in_${id}` as InputId,
    message: reminder(id, GOES_ON, false) as Message,
    origin,
    source: GOES_ON_SOURCE.name,
  }
}

export type Changeover = Readonly<{ entries: readonly EncodedEntry[]; admitted: Ordinary | null }>
export const NO_CHANGEOVER: Changeover = Object.freeze({ entries: [], admitted: null })

type GoesOn = Readonly<{ input: InputId; admitted: Ordinary | null }>

/**
 * What the next session goes on with. A Run that was cancelled leaves nothing that goes on by itself; one whose unit was paused
 * leaves it to the person, and where nobody is there, to nobody.
 */
function goesOnWith(
  { goingOn, pending, attendance }: WorkSnapshot,
  { run, outcome }: RunTerminal,
  source: DurableEvidence,
  paused: boolean,
): GoesOn | null {
  if (outcome !== 'handed-off' || (paused && attendance === 'unattended')) return null
  // A Run that never took the input it went on with leaves it waiting: that one goes on again.
  if (goingOn !== undefined && pending.includes(goingOn.input))
    return { input: goingOn.input, admitted: null }
  const admitted = goesOnInput(run, source)
  return { input: admitted.input, admitted }
}

/** The next session, in the commit that ends the Run of the handoff. */
export function changeover(
  snapshot: WorkSnapshot,
  terminal: RunTerminal,
  source: DurableEvidence,
  paused = false,
): Changeover {
  const { run, handedOff } = snapshot
  if (run.kind !== 'active' || handedOff?.run !== run.run) return NO_CHANGEOVER
  const message = batonMessage(run.run, handedOff.baton)
  if (message === null) throw new TypeError('a saved handoff has no message')
  const goes = goesOnWith(snapshot, terminal, source, paused)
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
      ...(paused && goes !== null ? { waits: true as const } : {}),
    },
    origin,
  )
  const admitted = goes?.admitted ?? null
  if (admitted === null) return { entries: [opened, said(message)], admitted }
  const routed = encodeEntry(
    {
      kind: 'intake.routed',
      input: admitted.input,
      destination: 'next-run',
      run: null,
      origin: source,
      source: GOES_ON_SOURCE,
    },
    origin,
  )
  return { entries: [opened, said(message), said(admitted.message, []), routed], admitted }
}
