/** `recorded`: what will be written to the source is on record, so it will be written. `isPartly`: some of it is in the source. */
export type CopyState =
  | Readonly<{ kind: 'building' }>
  | Readonly<{ kind: 'open' }>
  | Readonly<{ kind: 'landing'; isRecorded: boolean }>
  | Readonly<{ kind: 'rework'; isPartly: boolean }>
  | Readonly<{ kind: 'unfinished' }>
  | Readonly<{ kind: 'closed'; keptUntilMs: number }>

export type CopyOperation = 'look' | 'finish' | 'take-in' | 'go-back' | 'discard' | 'bring-back'

export type CopyFacts = Readonly<{
  hasChanges: boolean
  hasMarkers: boolean
  nowMs: number
  keepMs: number
}>

export type CopyEffect =
  | 'look'
  | 'look-with-clashes'
  | 'look-with-unwritten'
  | 'look-at-last'
  | 'queue'
  | 'write-on'
  | 'take-in'
  | 'record-and-go-back'
  | 'undo-taking-in'
  | 'stop-building'
  | 'close'
  | 'stop-landing-and-close'
  | 'lay-out-again'

export type CopyRefusal =
  | 'not-built'
  | 'not-discarded'
  | 'landing'
  | 'being-written'
  | 'partly-in-source'
  | 'markers-left'
  | 'closed'
  | 'expired'

export type CopyDecision =
  | Readonly<{ kind: 'do'; effect: CopyEffect; next: CopyState }>
  /** It is so already, or it is being done. */
  | Readonly<{ kind: 'unchanged' }>
  | Readonly<{ kind: 'refused'; reason: CopyRefusal }>

type Of<K extends CopyState['kind']> = Extract<CopyState, { kind: K }>
type Cell<K extends CopyState['kind']> = (state: Of<K>, facts: CopyFacts) => CopyDecision
type Row<K extends CopyState['kind']> = Readonly<Record<CopyOperation, Cell<K>>>

const OPEN: CopyState = { kind: 'open' }
const refused = (reason: CopyRefusal) => (): CopyDecision => ({ kind: 'refused', reason })
const unchanged = (): CopyDecision => ({ kind: 'unchanged' })
const go = (effect: CopyEffect, next: CopyState): CopyDecision => ({ kind: 'do', effect, next })
const looks = (effect: CopyEffect) => (state: CopyState) => go(effect, state)
const closes =
  (effect: CopyEffect) =>
  (_state: CopyState, { nowMs, keepMs }: CopyFacts) =>
    go(effect, { kind: 'closed', keptUntilMs: nowMs + keepMs })

const TABLE: { readonly [K in CopyState['kind']]: Row<K> } = {
  building: {
    look: refused('not-built'),
    finish: refused('not-built'),
    'take-in': refused('not-built'),
    'go-back': refused('not-built'),
    discard: (_state, { nowMs }) => go('stop-building', { kind: 'closed', keptUntilMs: nowMs }),
    'bring-back': refused('not-discarded'),
  },
  open: {
    look: looks('look'),
    finish: (_state, { hasChanges, hasMarkers }) =>
      hasChanges && hasMarkers
        ? refused('markers-left')()
        : hasChanges
          ? go('queue', { kind: 'landing', isRecorded: false })
          : unchanged(),
    'take-in': looks('take-in'),
    'go-back': looks('record-and-go-back'),
    discard: closes('close'),
    'bring-back': refused('not-discarded'),
  },
  landing: {
    look: looks('look'),
    finish: unchanged,
    'take-in': unchanged,
    'go-back': refused('landing'),
    discard: (state, facts) =>
      state.isRecorded
        ? refused('being-written')()
        : closes('stop-landing-and-close')(state, facts),
    'bring-back': refused('not-discarded'),
  },
  rework: {
    look: looks('look-with-clashes'),
    finish: ({ isPartly }, { hasMarkers }) =>
      hasMarkers
        ? refused('markers-left')()
        : go('queue', { kind: 'landing', isRecorded: isPartly }),
    // What people have in the source is not all in it then: only the landing itself knows what of it is theirs.
    'take-in': state => (state.isPartly ? unchanged() : looks('take-in')(state)),
    'go-back': ({ isPartly }) =>
      isPartly ? refused('partly-in-source')() : go('undo-taking-in', OPEN),
    discard: (state, facts) =>
      state.isPartly ? refused('being-written')() : closes('stop-landing-and-close')(state, facts),
    'bring-back': refused('not-discarded'),
  },
  unfinished: {
    look: looks('look-with-unwritten'),
    finish: (_state, { hasMarkers }) =>
      hasMarkers
        ? refused('markers-left')()
        : go('write-on', { kind: 'landing', isRecorded: true }),
    'take-in': unchanged,
    'go-back': refused('partly-in-source'),
    discard: closes('close'),
    'bring-back': refused('not-discarded'),
  },
  closed: {
    look: looks('look-at-last'),
    finish: refused('closed'),
    'take-in': refused('closed'),
    'go-back': refused('closed'),
    discard: unchanged,
    'bring-back': ({ keptUntilMs }, { nowMs }) =>
      nowMs < keptUntilMs ? go('lay-out-again', OPEN) : refused('expired')(),
  },
}

export function onCopy(state: CopyState, operation: CopyOperation, facts: CopyFacts): CopyDecision {
  const cell = TABLE[state.kind][operation] as Cell<CopyState['kind']>
  return cell(state as never, facts)
}

/** How a landing left its copy. `stopped` covers whatever ended it: a refusal of the source, a limit, a cancel. */
export type LandingExit = 'landed' | 'sent-back' | 'stopped'

export function copyAfterLanding(exit: LandingExit, isPartly: boolean): CopyState {
  if (exit === 'landed') return OPEN
  if (exit === 'sent-back') return { kind: 'rework', isPartly }
  return isPartly ? { kind: 'unfinished' } : OPEN
}
