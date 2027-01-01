import type { Exchange, StopReason } from './exchange.ts'

/** What comes to an exchange. Whether a brief covers it is asked of whoever keeps them, at that moment. */
export type ExchangeEvent =
  | Readonly<{ kind: 'colleague'; addressed: boolean; brief: boolean }>
  | Readonly<{ kind: 'person-speaks' }>
  | Readonly<{ kind: 'take-over' }>
  | Readonly<{ kind: 'hand-back'; brief: boolean; gone: boolean }>
  | Readonly<{ kind: 'stop'; why: StopReason }>
  | Readonly<{ kind: 'brief-gone' }>
  | Readonly<{ kind: 'finish'; by: string }>
  | Readonly<{ kind: 'quiet' }>
  | Readonly<{ kind: 'start'; session: string }>

export type Told = 'somebody-looks-for-you' | 'left-unanswered'
/** What goes with a new state. `void`: what was not given to the platform yet does not go; where `im` opened the session, its round is called off. `keep`: the word waits for the hand-back. `give`: it goes to the session that answers. */
export type Along = Readonly<{
  void: boolean
  word: 'give' | 'keep' | 'drop'
  tells: Told | null
}>
export type Barred =
  | 'answers-already'
  | 'taken-over'
  | 'stopped'
  | 'elsewhere'
  | 'no-brief'
  | 'cause-stands'
  | 'words-waiting'
  | 'not-yours'
export type Step =
  | Readonly<{ kind: 'to'; next: Exchange; along: Along }>
  | Readonly<{ kind: 'stays'; along: Along }>
  | Readonly<{ kind: 'barred'; why: Barred }>

const NOTHING: Along = { void: false, word: 'drop', tells: null }
const stays = (along: Partial<Along> = {}): Step => ({
  kind: 'stays',
  along: { ...NOTHING, ...along },
})
const barred = (why: Barred): Step => ({ kind: 'barred', why })

export const hasWaiting = ({ heard, given, noted }: Exchange): boolean => noted || given < heard
const isOwed = (now: Exchange): boolean => hasWaiting(now) || now.answered < now.heard

type Colleague = Extract<ExchangeEvent, { kind: 'colleague' }>
/** Who comes back where nothing goes on any more, or where their words were only kept for the person to pick. */
function anew(now: Exchange, { addressed, brief }: Colleague): Step {
  if (!addressed) return stays()
  if (!brief) return stays({ tells: 'somebody-looks-for-you' })
  // What the person had asked is over: a colleague who comes again looks for the assistant, not for that conversation.
  const home = now.home?.kind === 'reply' ? now.home : { kind: 'reply' as const, session: null }
  const next = { ...now, state: 'talking' as const, why: null, home }
  return { kind: 'to', next, along: { ...NOTHING, word: 'give' } }
}

function colleague(now: Exchange, event: Colleague): Step {
  switch (now.state) {
    case 'talking':
      return stays({ word: 'give' })
    case 'taken':
      return { kind: 'to', next: { ...now, noted: true }, along: { ...NOTHING, word: 'keep' } }
    case 'stopped':
      return now.why === 'late' ? anew(now, event) : stays({ tells: 'somebody-looks-for-you' })
    case 'over':
      return anew(now, event)
  }
}

function handBack(
  now: Exchange,
  { brief, gone }: Extract<ExchangeEvent, { kind: 'hand-back' }>,
): Step {
  if (now.state === 'talking') return stays()
  // Whose conversation was put away is answered from a new one.
  const isPutAway = now.why === 'archived' && now.home?.kind === 'reply'
  const home = now.home === null || isPutAway ? { kind: 'reply' as const, session: null } : now.home
  if (home.kind === 'reply' && !brief) return barred('no-brief')
  if (now.state === 'stopped' && !gone) return barred('cause-stands')
  // Picked by the person from what was said too long ago: they read the answer first, until something new is said.
  const onlyDrafts = now.why === 'late' || now.onlyDrafts
  const next = { ...now, state: 'talking' as const, why: null, home, noted: false, onlyDrafts }
  return { kind: 'to', next, along: { ...NOTHING, word: hasWaiting(now) ? 'give' : 'drop' } }
}

/** Nothing written so far may go: what the conversation of `im` is at is called off. A conversation of the person is theirs. */
const voided = (next: Exchange): Exchange =>
  next.home?.kind === 'reply' && next.home.session !== null ? { ...next, draft: 'void' } : next

function stop(now: Exchange, why: StopReason): Step {
  if (now.state === 'stopped') return stays()
  const tells = isOwed(now) ? 'left-unanswered' : null
  const next = voided({ ...now, state: 'stopped', why, noted: false })
  return { kind: 'to', next, along: { void: true, word: 'drop', tells } }
}

function start(now: Exchange, session: string): Step {
  if (now.state === 'over') {
    const home = { kind: 'work' as const, session }
    const next = { ...now, state: 'talking' as const, why: null, home, onlyDrafts: false }
    return { kind: 'to', next, along: NOTHING }
  }
  if (now.state === 'taken') return barred('taken-over')
  if (now.state === 'stopped') return barred('stopped')
  return barred(now.home?.kind === 'reply' ? 'answers-already' : 'elsewhere')
}

function takeOver(now: Exchange): Step {
  if (now.state === 'taken') return stays()
  const next = voided({ ...now, state: 'taken', why: null, noted: hasWaiting(now) })
  return { kind: 'to', next, along: { void: true, word: 'keep', tells: null } }
}

/** The one table of an exchange: every state meets every event, and an exchange that is nobody's yet is not here. */
export function stepOf(now: Exchange, event: ExchangeEvent): Step {
  switch (event.kind) {
    case 'colleague':
      return colleague(now, event)
    case 'person-speaks':
      // What they say there themselves is kept too: whoever gets it back has to know it.
      return now.state === 'taken' ? stays({ word: 'keep' }) : takeOver(now)
    case 'take-over':
      return takeOver(now)
    case 'hand-back':
      return handBack(now, event)
    case 'stop':
      return stop(now, event.why)
    case 'brief-gone':
      // It ends what is answered in the name of the person; what they asked themselves goes on.
      return now.state === 'talking' && now.home?.kind === 'reply' ? stop(now, 'no-brief') : stays()
    case 'finish':
      if (now.state !== 'talking' || now.home?.session !== event.by) return barred('not-yours')
      if (hasWaiting(now)) return barred('words-waiting')
      return { kind: 'to', next: { ...now, state: 'over' }, along: NOTHING }
    case 'quiet': {
      if (now.state === 'over' || (now.state === 'talking' && hasWaiting(now))) return stays()
      const tells = now.noted ? 'left-unanswered' : null
      const next = { ...now, state: 'over' as const, why: null, noted: false }
      return { kind: 'to', next, along: { ...NOTHING, tells } }
    }
    case 'start':
      return start(now, event.session)
  }
}
