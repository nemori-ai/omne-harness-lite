import { describe, expect, it } from 'vitest'
import { dispatchOf, type DispatchInput } from '../src/dispatch.ts'
import type { Exchange, ExchangeState } from '../src/exchange.ts'
import type { Heard } from '../src/heard.ts'
import { stepOf, type ExchangeEvent } from '../src/step.ts'
import { EXCHANGE } from './world.ts'

const STATES: readonly ExchangeState[] = ['talking', 'taken', 'stopped', 'over']
const WORK = { kind: 'work', session: 'w' } as const
const REPLY = { kind: 'reply', session: 'r' } as const
const of = (state: ExchangeState, more: Partial<Exchange> = {}): Exchange => ({
  ...EXCHANGE,
  state,
  home: REPLY,
  ...more,
})
/** What the table of the product says, a word a cell: the state after, or why not, then what goes along. */
function cell(now: Exchange, event: ExchangeEvent): string {
  const step = stepOf(now, event)
  if (step.kind === 'barred') return `no: ${step.why}`
  const { void: isVoid, word, tells } = step.along
  const along = [
    isVoid ? 'void' : '',
    word === 'drop' ? '' : word || 'no word',
    tells ?? '',
  ].filter(Boolean)
  return [step.kind === 'to' ? step.next.state : 'stays', ...along].join(' + ')
}
const row = (event: ExchangeEvent, more: Partial<Exchange> = {}) =>
  STATES.map(state => cell(of(state, more), event))

describe('the table of an exchange', () => {
  it('hears a colleague by who has it now', () => {
    const colleague = { kind: 'colleague', addressed: true, brief: true } as const
    const looksFor = 'stays + somebody-looks-for-you'
    expect(row(colleague)).toEqual(['stays + give', 'taken + keep', looksFor, 'talking + give'])
    expect(row({ ...colleague, brief: false })).toEqual([
      'stays + give',
      'taken + keep',
      looksFor,
      looksFor,
    ])
    expect(row({ ...colleague, addressed: false })[3]).toBe('stays')
  })

  it('makes room for the person whoever has it', () => {
    const over = 'taken + void + keep'
    expect(row({ kind: 'take-over' })).toEqual([over, 'stays', over, over])
    // What they go on saying is kept for whoever gets it back.
    expect(row({ kind: 'person-speaks' })).toEqual([over, 'stays + keep', over, over])
  })

  it('goes back to the assistant only while something covers it and its cause to stop is gone', () => {
    const back = { kind: 'hand-back', brief: true, gone: true } as const
    expect(row(back)).toEqual(['stays', 'talking', 'talking', 'talking'])
    expect(row({ ...back, gone: false })).toEqual([
      'stays',
      'talking',
      'no: cause-stands',
      'talking',
    ])
    expect(row({ ...back, brief: false }, { home: null })[1]).toBe('no: no-brief')
    expect(stepOf(of('taken', { home: null }), back)).toMatchObject({
      next: { home: { kind: 'reply', session: null } },
    })
    expect(row({ ...back, brief: false })).toEqual([
      'stays',
      'no: no-brief',
      'no: no-brief',
      'no: no-brief',
    ])
    expect(row({ ...back, brief: false }, { home: WORK })).toEqual([
      'stays',
      'talking',
      'talking',
      'talking',
    ])
    expect(cell(of('taken', { noted: true }), back)).toBe('talking + give')
  })

  it('is picked by the person from what came too late, for a draft alone, or asked about anew', () => {
    const kept = of('stopped', { why: 'late', heard: 1 })
    const picked = stepOf(kept, { kind: 'hand-back', brief: true, gone: true })
    expect(picked).toMatchObject({ next: { state: 'talking', why: null, onlyDrafts: true } })
    expect(picked.kind !== 'barred' && picked.along.word).toBe('give')
    const anew = { kind: 'colleague', addressed: true, brief: true } as const
    expect(stepOf(kept, anew)).toMatchObject({
      next: { state: 'talking', onlyDrafts: true },
      along: { word: 'give' },
    })
    expect(cell(kept, { ...anew, brief: false })).toBe('stays + somebody-looks-for-you')
    expect(cell(kept, { kind: 'take-over' })).toBe('taken + void + keep')
  })

  it('calls off what the conversation of the assistant is at, and never one of the person', () => {
    const draftAfter = (home: Exchange['home'], event: ExchangeEvent) => {
      const step = stepOf(of('talking', { home }), event)
      return step.kind === 'to' ? step.next.draft : 'did not move'
    }
    for (const event of [{ kind: 'take-over' }, { kind: 'stop', why: 'removed' }] as const) {
      expect(draftAfter(REPLY, event)).toBe('void')
      expect(draftAfter({ kind: 'reply', session: null }, event)).toBeUndefined()
      expect(draftAfter(WORK, event)).toBeUndefined()
    }
  })

  it('handed back goes on where it was, and in a new conversation only where that of the assistant was put away', () => {
    const back = { kind: 'hand-back', brief: true, gone: true } as const
    const after = (why: Exchange['why'], home: Exchange['home']) => {
      const step = stepOf(of('stopped', { why, home }), back)
      return step.kind === 'to' ? [step.next.home, step.next.onlyDrafts] : step.kind
    }
    expect(after('archived', REPLY)).toEqual([{ kind: 'reply', session: null }, false])
    expect(after('archived', WORK)).toEqual([WORK, false])
    expect(after('removed', REPLY)).toEqual([REPLY, false])
    expect(after('late', REPLY)).toEqual([REPLY, true])
  })

  it('asked about anew is free to be answered, unless what came too late still waits', () => {
    const anew = { kind: 'colleague', addressed: true, brief: true } as const
    expect(stepOf(of('over'), anew)).toMatchObject({ next: { home: REPLY, onlyDrafts: false } })
  })

  it('tells of what was left unanswered when it stops', () => {
    const stop = { kind: 'stop', why: 'removed' } as const
    expect(row(stop)).toEqual(['stopped + void', 'stopped + void', 'stays', 'stopped + void'])
    expect(cell(of('talking', { heard: 2, given: 2, answered: 1 }), stop)).toBe(
      'stopped + void + left-unanswered',
    )
    expect(cell(of('taken', { noted: true }), stop)).toBe('stopped + void + left-unanswered')
  })

  it('ends what is answered in the name of the person with the brief, and leaves their own question', () => {
    expect(row({ kind: 'brief-gone' })).toEqual(['stopped + void', 'stays', 'stays', 'stays'])
    expect(row({ kind: 'brief-gone' }, { home: WORK })).toEqual([
      'stays',
      'stays',
      'stays',
      'stays',
    ])
  })

  it('is over by the one who answers, with nothing left to answer', () => {
    expect(row({ kind: 'finish', by: 'r' })).toEqual([
      'over',
      'no: not-yours',
      'no: not-yours',
      'no: not-yours',
    ])
    expect(cell(of('talking'), { kind: 'finish', by: 'w' })).toBe('no: not-yours')
    expect(cell(of('talking', { heard: 1 }), { kind: 'finish', by: 'r' })).toBe('no: words-waiting')
    expect(cell(of('talking'), { kind: 'finish', by: 'r', unread: true })).toBe('no: words-waiting')
  })

  it('is over after days without a word, and says so of what nobody read', () => {
    expect(row({ kind: 'quiet' })).toEqual(['over', 'over', 'over', 'stays'])
    expect(cell(of('talking', { heard: 1 }), { kind: 'quiet' })).toBe('stays')
    expect(cell(of('taken', { noted: true }), { kind: 'quiet' })).toBe('over + left-unanswered')
  })

  it('is started by the person only where nobody has it, and is then of the session that started it', () => {
    const start = { kind: 'start', session: 'w' } as const
    expect(row(start)).toEqual(['no: answers-already', 'no: taken-over', 'no: stopped', 'talking'])
    expect(cell(of('talking', { home: WORK }), { kind: 'start', session: 'x' })).toBe(
      'no: elsewhere',
    )
    expect(stepOf(of('over'), start)).toMatchObject({ next: { home: WORK } })
  })

  it('has nothing noted once it moved on from the person, and is not for drafts alone when they ask', () => {
    const noted = of('taken', { noted: true, onlyDrafts: true })
    const next = (event: ExchangeEvent, now = noted) => {
      const step = stepOf(now, event)
      return step.kind === 'to' ? step.next : step.kind
    }
    expect(next({ kind: 'hand-back', brief: true, gone: true })).toMatchObject({ noted: false })
    expect(next({ kind: 'stop', why: 'asked' })).toMatchObject({ noted: false, why: 'asked' })
    expect(next({ kind: 'quiet' })).toMatchObject({ noted: false })
    expect(next({ kind: 'brief-gone' }, of('talking'))).toMatchObject({ why: 'no-brief' })
    const over = of('over', { onlyDrafts: true })
    expect(next({ kind: 'start', session: 'w' }, over)).toMatchObject({ onlyDrafts: false })
  })

  it('has an answer where no session has it', () => {
    const nobody = { home: null }
    expect(row({ kind: 'brief-gone' }, nobody)).toEqual(['stays', 'stays', 'stays', 'stays'])
    expect(row({ kind: 'finish', by: 'w' }, nobody)[0]).toBe('no: not-yours')
    expect(row({ kind: 'start', session: 'w' }, nobody)[0]).toBe('no: elsewhere')
  })

  it('goes on with the session that answered before', () => {
    const again = { kind: 'colleague', addressed: true, brief: true } as const
    expect(stepOf(of('over'), again)).toMatchObject({ next: { home: REPLY } })
    expect(stepOf(of('over', { home: null }), again)).toMatchObject({
      next: { home: { kind: 'reply', session: null } },
    })
  })

  it('looks for the assistant, not for the conversation of the person, once their question is over', () => {
    const step = stepOf(of('over', { home: WORK }), {
      kind: 'colleague',
      addressed: true,
      brief: true,
    })
    expect(step).toMatchObject({ next: { home: { kind: 'reply', session: null } } })
  })
})

const HEARD: Heard = {
  id: 'm1',
  kind: 'said',
  of: null,
  place: { id: 'g', name: 'g', kind: 'group' },
  topic: 't',
  quotes: null,
  from: { id: 'u', name: 'u', kind: 'colleague' },
  addressed: 'yes',
  text: 'hello',
  files: [],
  at: '2027-01-01T00:00:00.000Z',
}
const PRIVATE = { id: 'd', name: '', kind: 'private' } as const
const INPUT: DispatchInput = {
  heard: HEARD,
  speaker: 'colleague',
  late: false,
  known: null,
  word: null,
  exchange: null,
  brief: false,
  gone: true,
  asPerson: false,
}
const goes = (more: Partial<Omit<DispatchInput, 'heard'>>, heard: Partial<Heard> = {}): string => {
  const dispatch = dispatchOf({ ...INPUT, ...more, heard: { ...HEARD, ...heard } })
  if (dispatch.kind === 'exchange')
    return `exchange: ${dispatch.step.kind}, ${dispatch.step.along.word}`
  if ('why' in dispatch) return `${dispatch.kind}: ${dispatch.why}`
  return 'what' in dispatch ? `${dispatch.kind}: ${dispatch.what}` : dispatch.kind
}

describe('where a word goes', () => {
  it('goes by where it is said, and by who said it', () => {
    const over = of('over')
    const unaddressed = { addressed: 'no' } as const
    const inPrivate = { ...unaddressed, place: PRIVATE }
    expect(goes({ exchange: over, brief: true }, inPrivate)).toBe('exchange: to, give')
    expect(goes({ exchange: over, brief: true }, unaddressed)).toBe('exchange: stays, drop')
    const self = { speaker: 'self', exchange: of('taken'), brief: true } as const
    expect(goes(self)).toBe('exchange: to, drop')
    expect(goes(self, { place: PRIVATE })).toBe('exchange: stays, keep')
    expect(goes({ late: true, exchange: of('talking') }, unaddressed)).toBe('tell: late')
    expect(goes({ late: true, exchange: of('over') }, unaddressed)).toBe('ignore: not-ours')
    expect(goes({ late: true, exchange: of('over', { home: null }) })).toBe('tell: late')
    expect(goes({ asPerson: true })).toBe('tell: no-brief')
  })

  it('asks in the order of the product, and the first that holds decides', () => {
    const talking = of('talking')
    expect(goes({ known: 'seen', speaker: 'bot', exchange: talking })).toBe('ignore: seen')
    expect(goes({ known: 'own', exchange: talking })).toBe('ignore: own')
    expect(goes({ speaker: 'bot', exchange: talking })).toBe('ignore: bot')
    expect(goes({ word: 'binding', exchange: talking }, { place: PRIVATE })).toBe('binding')
    expect(goes({ word: 'card', brief: true }, { place: PRIVATE })).toBe('card')
    expect(goes({ word: 'binding', exchange: talking })).toBe('exchange: stays, give')
    expect(goes({ exchange: talking }, { addressed: 'no' })).toBe('exchange: stays, give')
    expect(goes({ brief: true })).toBe('open')
    expect(goes({})).toBe('tell: no-brief')
    expect(goes({ speaker: 'self' })).toBe('tell: self-spoke')
    expect(goes({ brief: true }, { addressed: 'no' })).toBe('ignore: not-ours')
    expect(goes({ brief: true }, { addressed: 'unsaid' })).toBe('ignore: not-ours')
    expect(goes({ brief: true }, { addressed: 'no', place: PRIVATE })).toBe('open')
  })

  it('hears a private word on the account of the person only where they said so', () => {
    expect(goes({ asPerson: true }, { place: PRIVATE })).toBe('ignore: not-ours')
    expect(goes({ asPerson: true, brief: true }, { place: PRIVATE })).toBe('open')
    expect(goes({ asPerson: true, exchange: of('talking') }, { place: PRIVATE })).toBe(
      'exchange: stays, give',
    )
  })

  it('takes what comes late for the question of the person, and gathers the rest for them to pick from', () => {
    const late = { late: true } as const
    expect(goes({ ...late, exchange: of('talking', { home: WORK }) })).toBe('exchange: stays, give')
    expect(goes({ ...late, exchange: of('talking') })).toBe('tell: late')
    expect(goes({ ...late, exchange: of('over', { home: WORK }), brief: true })).toBe('kept')
    expect(goes({ ...late, exchange: of('talking'), brief: true })).toBe('kept')
    expect(goes({ ...late, exchange: of('stopped', { why: 'removed' }), brief: true })).toBe(
      'tell: late',
    )
    expect(goes({ ...late, exchange: of('stopped', { why: 'late' }), brief: true })).toBe('kept')
    expect(goes({ ...late, exchange: of('over') }, { addressed: 'no' })).toBe('ignore: not-ours')
    expect(goes({ ...late, exchange: of('taken') })).toBe('exchange: to, keep')
    expect(goes({ ...late, brief: true })).toBe('kept')
    expect(goes(late)).toBe('tell: late')
  })

  it('takes over when the person speaks, and goes back when they name the assistant', () => {
    expect(goes({ speaker: 'self', exchange: of('talking') }, { addressed: 'no' })).toBe(
      'exchange: to, keep',
    )
    expect(goes({ speaker: 'self', exchange: of('taken', { noted: true }), brief: true })).toBe(
      'exchange: to, give',
    )
    expect(goes({ speaker: 'self', exchange: of('taken') })).toBe('tell: no-brief')
  })

  it('passes on a change of a message only where it is talked about', () => {
    expect(goes({ exchange: of('talking') }, { kind: 'edited', of: 'm0' })).toBe('change')
    expect(goes({}, { kind: 'withdrawn', of: 'm0' })).toBe('ignore: not-ours')
  })
})
