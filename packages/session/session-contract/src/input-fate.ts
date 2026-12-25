import type { SessionEntry, SessionEntryKind } from './entries.ts'
import type { InputId, RunId, SessionId } from './identity.ts'
import type { Attendance, RunTerminal } from './values.ts'

/** `continuedBy`: the work went on in that session, and what becomes of it is told there. A pending input went there itself. */
type Open = Readonly<{ continuedBy?: SessionId }>
export type InputFate =
  | (Readonly<{ kind: 'pending'; returnedFrom: RunId | null }> & Open)
  | (Readonly<{ kind: 'taken'; run: RunId }> & Open)
  | (Readonly<{ kind: 'answered'; run: RunId; terminal: 'active' | RunTerminal['outcome'] }> & Open)
  | Readonly<{ kind: 'settled'; by: 'cancelled' | 'archived' | 'frozen'; run: RunId | null }>
  | Readonly<{ kind: 'refused'; reason: string }>

/** The entry kinds the fate of an input is folded from; a reader asks the log for these only. */
export const INPUT_FATE_KINDS: readonly SessionEntryKind[] = Object.freeze([
  'intake.routed',
  'intake.handed-over',
  'run.started',
  'run.batch-taken',
  'message.assistant',
  'run.terminal',
  'intake.released',
  'intake.taken-back',
  'session.archived',
  'session.frozen',
  'session.handed-off',
  'control.progress',
])

type HandedOff = Readonly<{ successor: SessionId; run: RunId | null }>
type Fold = Readonly<{
  fate: InputFate
  frozen: boolean
  lapses: RunId | null
  handedOff: HandedOff | null
  /** It chose the loop of this session: it never goes along. */
  stays: boolean
}>
type Entry<K extends SessionEntryKind> = Extract<SessionEntry, { kind: K }>
type Step<K extends SessionEntryKind> = (input: InputId, fold: Fold, entry: Entry<K>) => InputFate

const runOf = (fate: InputFate): RunId | null => ('run' in fate ? fate.run : null)

// What the end of a Run does to an input it holds: the same table as the reducer's leases.
const ENDED: { readonly [O in RunTerminal['outcome']]: (run: RunId) => InputFate } = {
  failed: run => ({ kind: 'pending', returnedFrom: run }),
  cancelled: run => ({ kind: 'settled', by: 'cancelled', run }),
  completed: run => ({ kind: 'answered', run, terminal: 'completed' }),
}

/** The end of the Run that handed off ends no work: what it took goes on as part of it, and what waited goes there. */
function afterHandoff({ fate, stays }: Fold, { successor, run }: HandedOff): InputFate {
  const waited = fate.kind === 'pending' && !stays
  const took = (fate.kind === 'taken' || fate.kind === 'answered') && fate.run === run
  return waited || took ? { continuedBy: successor, ...fate } : fate
}

function afterTerminal(fold: Fold, { run, outcome }: RunTerminal): InputFate {
  const { fate, lapses, handedOff } = fold
  if (handedOff?.run === run) return afterHandoff(fold, handedOff)
  const open = fate.kind === 'pending' || fate.kind === 'taken'
  if (open && outcome === 'failed' && lapses === run)
    return { kind: 'answered', run, terminal: outcome }
  if (runOf(fate) !== run) return fate
  if (fate.kind === 'answered') return { ...fate, terminal: outcome }
  return fate.kind === 'taken' ? ENDED[outcome](run) : fate
}

const handedOver: Step<'intake.handed-over'> = (input, { fate }, entry) =>
  entry.input === input && entry.result.kind === 'rejected' && fate.kind === 'pending'
    ? { kind: 'refused', reason: entry.result.reason }
    : fate

const batchTaken: Step<'run.batch-taken'> = (input, { fate }, entry) =>
  entry.batch.ordered.includes(input) ? { kind: 'taken', run: entry.run } : fate

const replied: Step<'message.assistant'> = (_input, { fate }) =>
  fate.kind === 'taken' ? { kind: 'answered', run: fate.run, terminal: 'active' } : fate

const released: Step<'intake.released'> = (input, { fate, frozen }, entry) =>
  fate.kind === 'pending' && entry.inputs.includes(input)
    ? { kind: 'settled', by: frozen ? 'frozen' : 'cancelled', run: null }
    : fate

const takenBack: Step<'intake.taken-back'> = (input, { fate }, entry) =>
  entry.input === input ? { kind: 'settled', by: 'cancelled', run: null } : fate

const archived: Step<'session.archived'> = (_input, { fate }) =>
  fate.kind === 'pending' || fate.kind === 'taken'
    ? { kind: 'settled', by: 'archived', run: runOf(fate) }
    : fate

const forwarded: Step<'session.handed-off'> = (input, { fate }, entry) =>
  fate.kind === 'pending' && entry.forwarded.includes(input)
    ? { ...fate, continuedBy: entry.successor }
    : fate

const undelivered: Step<'control.progress'> = (input, { fate }, { fact }) => {
  if (fact?.kind !== 'continuity-handoff') return fate
  const found = fact.undelivered?.find(item => item.input === input)
  return found === undefined ? fate : { kind: 'refused', reason: found.reason }
}

const STEPS: { readonly [K in SessionEntryKind]?: Step<K> } = {
  'intake.handed-over': handedOver,
  'run.batch-taken': batchTaken,
  'message.assistant': replied,
  'run.terminal': (_input, fold, entry) => afterTerminal(fold, entry.terminal),
  'intake.released': released,
  'intake.taken-back': takenBack,
  'session.archived': archived,
  'session.handed-off': forwarded,
  'control.progress': undelivered,
}

const accepts = (
  input: InputId,
  entry: SessionEntry,
): entry is Extract<Entry<'intake.routed'>, { input: InputId }> =>
  entry.kind === 'intake.routed' && 'input' in entry && entry.input === input

/** The Run that carries the input after this entry: the one that started with it or accepted it. */
function carrierAfter(input: InputId, entry: SessionEntry, active: RunId | null): RunId | null {
  if (entry.kind === 'run.started') return entry.initial.includes(input) ? entry.run : null
  const accepted =
    entry.kind === 'intake.handed-over' && entry.input === input && entry.result.kind === 'accepted'
  return accepted ? active : null
}

const wentOn = (fate: InputFate): boolean => 'continuedBy' in fate

/** Where one input is now, from the entries of its session in log order. Null: never accepted. */
export function foldInputFate(
  input: InputId,
  entries: Iterable<SessionEntry>,
  attendance: Attendance,
): InputFate | null {
  let fate: InputFate | null = null
  let frozen = false
  let active: RunId | null = null
  let carrier: RunId | null = null
  let handedOff: HandedOff | null = null
  let stays = false
  for (const entry of entries) {
    if (accepts(input, entry)) {
      fate = { kind: 'pending', returnedFrom: null }
      stays = entry.stays === true
    }
    if (entry.kind === 'session.frozen') frozen = true
    if (entry.kind === 'run.started') active = entry.run
    if (entry.kind === 'session.handed-off') handedOff = { successor: entry.successor, run: active }
    carrier = carrierAfter(input, entry, active) ?? carrier
    const lapses = attendance === 'unattended' ? carrier : null
    const step = STEPS[entry.kind] as Step<SessionEntryKind> | undefined
    // What went on is told in the session it went to, but for an input that no session there took.
    if (
      fate !== null &&
      step !== undefined &&
      (!wentOn(fate) || step === STEPS['control.progress'])
    )
      fate = step(input, { fate, frozen, lapses, handedOff, stays }, entry)
  }
  return fate
}
