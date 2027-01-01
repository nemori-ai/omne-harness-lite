import type { Exchange } from '../src/exchange.ts'
import { clearToSend, sendStep, type SendState } from '../src/sending.ts'
import { stepOf, type ExchangeEvent } from '../src/step.ts'

/** The world of docs/architecture/verification/im-exchange/ImExchange.tla, walked to its end on the decisions of the source. A rule can be replaced, to see that breaking it is seen. */
export type Rules = Readonly<{
  stepOf: typeof stepOf
  clearToSend: typeof clearToSend
  sendStep: typeof sendStep
  /** Whether a message goes on a card first. */
  shown(home: 'reply' | 'work', lets: boolean): boolean
  /** What pressing a card does whose draft is void. */
  oldCard: 'nothing' | 'lets-the-next'
}>
export const RULES: Rules = {
  stepOf,
  clearToSend,
  sendStep,
  shown: (home, lets) => home === 'work' || !lets,
  oldCard: 'nothing',
}

type Draft = Readonly<{ state: 'card' | 'ready' | SendState; unseen: boolean }>
type World = Readonly<{
  ex: Exchange | null
  lets: boolean
  brief: boolean
  draft: Draft | null
  taken: number
  oldCard: boolean
  told: boolean
  left: number
  crashes: number
}>
export const EXCHANGE: Exchange = {
  id: 'e',
  account: 'a',
  place: { id: 'g', name: 'g', kind: 'group' },
  with: null,
  topic: 't',
  state: 'talking',
  why: null,
  home: null,
  heard: 0,
  given: 0,
  batch: null,
  answered: 0,
  handing: null,
  noted: false,
  outsiders: false,
  onlyDrafts: false,
  introduced: false,
  sentAt: [],
  lastAt: '2027-01-01T00:00:00.000Z',
  version: 1,
}
const NOW = '2027-01-01T00:00:00.000Z'
const START: World = {
  ex: null,
  lets: false,
  brief: true,
  draft: null,
  taken: 0,
  oldCard: false,
  told: false,
  left: 6,
  crashes: 0,
}
const REPLY = { kind: 'reply', session: 'r' } as const
const WORK = { kind: 'work', session: 'w' } as const
const UNSENT = new Set(['card', 'ready', 'waiting'])

export type Finding = Readonly<{ rule: string; path: readonly string[] }>
export type Walk = Readonly<{ found: Finding | null; states: number; steps: number }>

/** Counters only matter by how far apart they are, and never by more than two. */
function settled(world: World): World {
  if (world.ex === null) return world
  const { heard, given, answered } = world.ex
  const waits = Math.min(heard - given, 2)
  const owed = answered < heard ? 1 : 0
  const session = world.ex.home?.kind === 'work' ? 'w' : 'r'
  const home = world.ex.home === null ? null : { ...world.ex.home, session }
  return { ...world, ex: { ...world.ex, heard: 2, given: 2 - waits, answered: 2 - owed, home } }
}

export function walk(rules: Rules = RULES): Walk {
  const seen = new Map<string, Readonly<{ from: string | null; by: string }>>()
  const queue: World[] = []
  let steps = 0
  const add = (world: World, from: string | null, by: string): string => {
    const key = JSON.stringify(settled(world))
    if (!seen.has(key)) {
      seen.set(key, { from, by })
      queue.push(settled(world))
    }
    return key
  }
  const pathTo = (key: string): readonly string[] => {
    const path: string[] = []
    for (let at = seen.get(key); at !== undefined; at = seen.get(at.from ?? '')) path.push(at.by)
    return path.reverse()
  }
  add(START, null, 'start')
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const world = next
    const from = JSON.stringify(world)
    let found: Finding | null = null
    const go = (by: string, change: Partial<World>, broken: string | null = null): void => {
      steps += 1
      const key = add({ ...world, ...change }, from, by)
      if (broken !== null) found ??= { rule: broken, path: [...pathTo(from), by, key].slice(0, -1) }
    }
    moves(world, rules, go)
    if (found !== null) return { found, states: seen.size, steps }
    if (stuck(world, rules)) {
      const path = pathTo(from)
      return { found: { rule: 'Settles', path }, states: seen.size, steps }
    }
  }
  return { found: null, states: seen.size, steps }
}

/** Words wait for a session that goes on, and nothing of ours can move. */
function stuck(world: World, rules: Rules): boolean {
  if (world.ex?.state !== 'talking' || world.ex.given >= world.ex.heard) return false
  let count = 0
  moves({ ...world, left: 0 }, rules, () => (count += 1))
  return count === 0
}

type Go = (by: string, change: Partial<World>, broken?: string | null) => void

function moves(world: World, rules: Rules, go: Go): void {
  if (world.left > 0) outside(world, rules, go)
  ours(world, rules, go)
}

/** Whether what is written is void once the exchange is told to void it. */
function voided({ draft, oldCard }: World): Partial<World> {
  return draft !== null && UNSENT.has(draft.state)
    ? { draft: null, taken: 0, oldCard: oldCard || draft.state === 'card' }
    : {}
}

function outside(world: World, rules: Rules, go: Go): void {
  const { ex, brief, draft } = world
  const left = world.left - 1
  const event = (by: string, what: ExchangeEvent, change: Partial<World> = {}): void => {
    if (ex === null) return
    const step = rules.stepOf(ex, what)
    if (step.kind === 'barred') return
    const after = step.kind === 'to' ? step.next : ex
    const { along } = step
    const isWord = what.kind === 'colleague'
    // A word is counted where it goes on to a session or is kept; the rest was dealt with by telling the person.
    const heard = isWord && along.word !== 'drop' ? after.heard + 1 : after.heard
    const isGiven = along.word === 'give'
    const next = { ...after, heard, given: isGiven || along.word === 'keep' ? after.given : heard }
    const isLost =
      isWord &&
      ex.state === 'taken' &&
      (along.word === 'drop' || !after.noted) &&
      along.tells === null
    const isTheirs = ex.home?.kind === 'work' && after.home?.kind === 'work'
    const crossed = isWord && ex.state === 'over' && after.state === 'talking' && isTheirs
    go(
      by,
      {
        left,
        ...change,
        ...(along.void ? voided(world) : {}),
        ...(isWord && isGiven && draft !== null ? { draft: { ...draft, unseen: true } } : {}),
        ex: next,
        told: world.told || along.tells !== null,
      },
      isLost ? 'NothingLost' : crossed ? 'AskedOnlyByMe' : null,
    )
  }
  if (ex === null) {
    if (brief) go('a colleague comes', { left, ex: { ...EXCHANGE, home: REPLY, heard: 1 } })
    else go('a colleague comes, nobody answers', { left, told: true })
  }
  event('a colleague speaks', { kind: 'colleague', addressed: true, brief })
  event('the person takes over', { kind: 'take-over' })
  event('the person speaks', { kind: 'person-speaks' })
  event('it is stopped', { kind: 'stop', why: 'too-many' })
  event('it is handed back', { kind: 'hand-back', brief, gone: true })
  event('nobody spoke for days', { kind: 'quiet' })
  for (const state of ['card', 'ready'] as const) {
    if (draft !== null) break
    const written = { draft: { state, unseen: false }, taken: 0 } as const
    const by = `the person sends it to ask (${state})`
    if (ex === null) go(by, { left, ...written, ex: { ...EXCHANGE, home: WORK } })
    else event(by, { kind: 'start', session: 'w' }, written)
  }
  go('the person changes what they let through', { left, lets: !world.lets })
  if (!brief) go('a brief is written', { left, brief: true })
  else if (ex === null) go('the brief is taken back', { left, brief: false })
  else event('the brief is taken back', { kind: 'brief-gone' }, { brief: false })
}

function ours(world: World, rules: Rules, go: Go): void {
  const { ex, draft, lets, oldCard, taken } = world
  if (ex === null) return
  const none = { draft: null, taken: 0 } as const
  const box = ex.heard - ex.given
  const kind = ex.home?.kind ?? 'reply'
  if (ex.state === 'talking' && draft === null) {
    const dealt = { ...ex, given: ex.heard, answered: ex.heard }
    if (box > 0) {
      const card = rules.shown(kind, lets)
      const state = card ? 'card' : 'ready'
      const unseen = kind === 'work' && !card ? 'FollowUpWasShown' : null
      go('it writes', { ex: dealt, draft: { state, unseen: false }, taken: 0 }, unseen)
      go('it has nothing to say', { ex: dealt })
    }
    const over = rules.stepOf(ex, { kind: 'finish', by: ex.home?.session ?? '' })
    if (over.kind === 'to') go('it is over', { ex: over.next })
  }
  if (oldCard) {
    const lets = rules.oldCard === 'lets-the-next' && draft?.state === 'card'
    const change = lets ? { draft: { ...draft, state: 'ready' as const } } : {}
    go('an old card is pressed', { oldCard: false, ...change }, lets ? 'OldCardOpensNothing' : null)
  }
  if (draft === null) return
  if (draft.state === 'card') {
    // A new word ends the round that waits on the card, where the session is our own.
    if (draft.unseen && kind === 'reply') go('the card is void', { ...none, oldCard: true })
    go('the person lets it through', { draft: { ...draft, state: 'ready' } })
    go('the person does not', none)
    return
  }
  sending(world, rules, go, ex, draft, taken)
}

function sending(
  world: World,
  rules: Rules,
  go: Go,
  ex: Exchange,
  draft: Draft,
  taken: number,
): void {
  const none = { draft: null, taken: 0 } as const
  const box = ex.heard - ex.given
  if (draft.state === 'card') return
  const state = draft.state === 'ready' ? null : draft.state
  const session = ex.home?.session ?? ''
  if (state === null || state === 'waiting') {
    // The words of this moment are as far as the draft knows: what waits to be handed over came after it.
    const unseen = draft.unseen || box > 0
    const seen = { ...ex, given: ex.heard }
    const clear = rules.clearToSend(seen, { session, unseen, now: NOW, hourly: 20 })
    const step = rules.sendStep(state, { kind: 'give', clear })
    const isUnbidden = ex.home?.kind === 'reply' && !world.brief
    const broken =
      ex.state !== 'talking'
        ? 'QuietOnceTakenOver'
        : unseen
          ? 'NeverBehind'
          : isUnbidden
            ? 'OnlyInMyName'
            : null
    if (step.act === 'give')
      go('it is written down', { draft: { ...draft, state: 'sending' } }, broken)
    else go('it is not sent', none)
    return
  }
  const settle = (by: string, event: Parameters<typeof sendStep>[1], took: number): void => {
    const step = rules.sendStep(state, event)
    const total = taken + took + (step.act === 'give' ? 1 : 0)
    const broken = total > 1 ? 'OnceOnly' : null
    const isEnded = step.state === 'sent' || step.state === 'refused' || step.state === 'unsure'
    go(
      by,
      {
        ...(isEnded ? none : { draft: { ...draft, state: step.state ?? 'ready' }, taken: total }),
        told: world.told || step.act === 'tell',
      },
      broken,
    )
  }
  if (state === 'sending') {
    settle(
      'it goes and we hear',
      { kind: 'answered', answer: { kind: 'sent', id: 'm', place: 'g', topic: null } },
      1,
    )
    settle(
      'it is refused',
      { kind: 'answered', answer: { kind: 'refused', reason: '', gone: false } },
      0,
    )
    settle('it is too soon', { kind: 'answered', answer: { kind: 'too-soon', afterMs: 1 } }, 0)
    for (const took of [0, 1])
      settle('no answer comes', { kind: 'answered', answer: { kind: 'unknown', reason: '' } }, took)
    if (world.crashes === 0)
      for (const took of [0, 1]) {
        const step = rules.sendStep('sending', { kind: 'restarted' })
        const total = taken + took + (step.act === 'give' ? 1 : 0)
        const next = { ...draft, state: step.state ?? 'ready' } as Draft
        go(
          'the process falls',
          { crashes: 1, draft: next, taken: total },
          total > 1 ? 'OnceOnly' : null,
        )
      }
  }
  if (state === 'unknown')
    for (const looksLeft of [0, 1]) {
      const answer =
        taken > 0
          ? ({ kind: 'found', id: 'm', place: 'g', topic: null } as const)
          : ({ kind: 'not-there' } as const)
      settle('it is looked for', { kind: 'found', answer, looksLeft }, 0)
    }
}
