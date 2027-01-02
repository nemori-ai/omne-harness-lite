import type { SessionEntry, SessionEntryKind } from './entries.ts'
import type { InputId, RunId } from './identity.ts'
import { isGoesOnInput } from './changeover.ts'
import { bracketAfter } from './input-leases.ts'
import type { Attendance, RunTerminal } from './values.ts'

/** What becomes of an input. One whose Run handed off goes on with the work: it is taken until the work ends, and ends as the work does. */
export type InputFate =
  | Readonly<{ kind: 'pending'; returnedFrom: RunId | null }>
  | Readonly<{ kind: 'taken'; run: RunId }>
  | Readonly<{ kind: 'answered'; run: RunId; terminal: 'active' | Concluded }>
  | Readonly<{ kind: 'settled'; by: 'cancelled' | 'archived' | 'frozen'; run: RunId | null }>
  | Readonly<{ kind: 'refused'; reason: string }>
type Concluded = Exclude<RunTerminal['outcome'], 'handed-off'>

/** The entry kinds the fate of an input is folded from; a reader asks the log for these only. */
export const INPUT_FATE_KINDS: readonly SessionEntryKind[] = Object.freeze([
  'intake.routed',
  'intake.handed-over',
  'run.started',
  'message.delivered',
  'run.batch-taken',
  'message.assistant',
  'run.terminal',
  'intake.released',
  'intake.dropped',
  'intake.taken-back',
  'session.archived',
  'session.frozen',
  'session.opened',
])

export type FateEntry =
  | Exclude<SessionEntry, { kind: 'message.delivered' | 'message.assistant' }>
  | Readonly<{ kind: 'message.assistant' }>
  | Readonly<{ kind: 'message.delivered'; input: InputId }>

/** `begun`: the Run that started with it. `lent`: that Run took it with its start, and may still refuse it. `lapses`: the Run whose failure settles it, where nobody is there to go on. */
type Fold = Readonly<{
  fate: InputFate
  frozen: boolean
  begun: RunId | null
  lapses: RunId | null
  lent: boolean
}>
type Entry<K extends SessionEntryKind> = Extract<SessionEntry, { kind: K }>
type Step<K extends SessionEntryKind> = (input: InputId, fold: Fold, entry: Entry<K>) => InputFate

const runOf = (fate: InputFate): RunId | null => ('run' in fate ? fate.run : null)

// The same table as the reducer's leases. What a Run that handed off took it keeps until the next session opens, in the same commit.
const ENDED: { readonly [O in RunTerminal['outcome']]: (run: RunId) => InputFate } = {
  failed: run => ({ kind: 'pending', returnedFrom: run }),
  cancelled: run => ({ kind: 'settled', by: 'cancelled', run }),
  completed: run => ({ kind: 'answered', run, terminal: 'completed' }),
  'handed-off': run => ({ kind: 'taken', run }),
}

function afterTerminal({ fate, begun, lapses }: Fold, { run, outcome }: RunTerminal): InputFate {
  const open = fate.kind === 'pending' || fate.kind === 'taken'
  if (open && outcome === 'failed' && lapses === run)
    return { kind: 'answered', run, terminal: outcome }
  if (fate.kind === 'pending' && outcome === 'cancelled' && begun === run)
    return ENDED[outcome](run)
  if (runOf(fate) !== run) return fate
  if (fate.kind === 'answered')
    return outcome === 'handed-off' ? ENDED[outcome](run) : { ...fate, terminal: outcome }
  return fate.kind === 'taken' ? ENDED[outcome](run) : fate
}

const handedOver: Step<'intake.handed-over'> = (input, { fate, lent }, entry) =>
  entry.input === input && entry.result.kind === 'rejected' && (fate.kind === 'pending' || lent)
    ? { kind: 'refused', reason: entry.result.reason }
    : fate

const released: Step<'intake.released'> = (input, { fate, frozen }, entry) =>
  fate.kind === 'pending' && entry.inputs.includes(input)
    ? { kind: 'settled', by: frozen ? 'frozen' : 'cancelled', run: null }
    : fate

const gone = (
  input: InputId,
  { fate }: Fold,
  entry: Entry<'intake.taken-back'> | Entry<'intake.dropped'>,
): InputFate => (entry.input === input ? { kind: 'settled', by: 'cancelled', run: null } : fate)

const archived: Step<'session.archived'> = (_input, { fate }) =>
  fate.kind === 'pending' || fate.kind === 'taken'
    ? { kind: 'settled', by: 'archived', run: runOf(fate) }
    : fate

const STEPS: { readonly [K in SessionEntryKind]?: Step<K> } = {
  'intake.handed-over': handedOver,
  'run.terminal': (_input, fold, entry) => afterTerminal(fold, entry.terminal),
  'intake.released': released,
  'intake.dropped': gone,
  'intake.taken-back': gone,
  'session.archived': archived,
}

function bracketed(
  input: InputId,
  { fate, tail }: Readonly<{ fate: InputFate | null; tail: readonly InputId[] }>,
  entry: FateEntry,
  active: RunId | null,
): Readonly<{ fate: InputFate | null; tail: readonly InputId[] }> {
  if (entry.kind === 'intake.handed-over') return { fate, tail }
  const [waits, taken] = (['pending', 'taken'] as const).map(kind =>
    fate?.kind === kind ? [input] : [],
  ) as [InputId[], InputId[]]
  const now = bracketAfter({ pending: waits, taken, unanswered: taken, tail }, entry, active)
  const open = now.unanswered.includes(input)
  const moved = now.taken.length > taken.length || open !== taken.length > 0
  const run = active ?? (fate === null ? null : runOf(fate))
  if (!moved || run === null) return { fate, tail: now.tail }
  return {
    fate: open ? { kind: 'taken', run } : { kind: 'answered', run, terminal: 'active' },
    tail: now.tail,
  }
}

const accepts = (input: InputId, entry: FateEntry): entry is Accepted =>
  entry.kind === 'intake.routed' && 'input' in entry && entry.input === input

/** The Run that carries the input after this entry: the one that started with it, accepted it or took it. */
function carrierAfter(input: InputId, entry: FateEntry, active: RunId | null): RunId | null {
  if (entry.kind === 'run.started') return entry.initial.includes(input) ? entry.run : null
  const accepted =
    entry.kind === 'intake.handed-over' && entry.input === input && entry.result.kind === 'accepted'
  return accepted ? active : null
}

const FRESH: InputFate = Object.freeze({ kind: 'pending', returnedFrom: null })

type Accepted = Exclude<Entry<'intake.routed'>, { task: unknown }>
type Followed = Readonly<{ input: InputId; fate: InputFate; wentWith: RunId | null }>
function handedOn(at: Followed, { after, goesOn }: Entry<'session.opened'>): Followed {
  const nobodyGoesOn = at.fate.kind === 'pending' && goesOn === null && isGoesOnInput(at.input)
  if (at.fate.kind !== 'taken' && !nobodyGoesOn) return at
  return goesOn === null
    ? { ...at, wentWith: after, fate: { kind: 'answered', run: after, terminal: 'failed' } }
    : { input: goesOn.input, wentWith: after, fate: FRESH }
}

/** Where one input is now, from the entries of its session in log order. Null: never accepted. */
export function foldInputFate(
  asked: InputId,
  entries: Iterable<FateEntry>,
  attendance: Attendance,
): InputFate | null {
  let input = asked
  let fate: InputFate | null = null
  let frozen = false
  let active: RunId | null = null
  let carrier: RunId | null = null
  let begun: RunId | null = null
  let wentWith: RunId | null = null
  let rides = false
  let lent = false
  let tail: readonly InputId[] = []
  for (const entry of entries) {
    if (entry.kind === 'run.started') active = entry.run
    ;({ fate, tail } = bracketed(input, { fate, tail }, entry, active))
    if (entry.kind === 'run.terminal') active = null
    if (entry.kind === 'run.started') lent = fate?.kind === 'taken'
    if (entry.kind === 'run.batch-taken' || entry.kind === 'message.assistant') lent = false
    if (accepts(input, entry)) {
      fate = FRESH
      rides = entry.source.rides === true
    }
    if (entry.kind === 'session.frozen') frozen = true
    if (entry.kind === 'run.started') begun = entry.initial.includes(input) ? entry.run : null
    carrier = carrierAfter(input, entry, active) ?? carrier
    if (fate === null) continue
    if (entry.kind === 'session.opened')
      ({ input, fate, wentWith } = handedOn({ input, fate, wentWith }, entry))
    if (fate.kind === 'taken') carrier = fate.run
    const ridesFree = rides && fate.kind === 'pending'
    const lapses = attendance === 'unattended' && !ridesFree ? carrier : null
    const step = STEPS[entry.kind] as ((...of: readonly unknown[]) => InputFate) | undefined
    if (step !== undefined)
      fate = step(input, { fate, frozen, begun: ridesFree ? null : begun, lapses, lent }, entry)
  }
  return fate === FRESH && wentWith !== null ? { kind: 'taken', run: wentWith } : fate
}
