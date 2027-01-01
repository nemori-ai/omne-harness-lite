import { describe, expect, it } from 'vitest'
import { threadKey } from '../src/exchange.ts'
import type { Heard } from '../src/heard.ts'
import { clearToSend, sendStep, type SendEvent, type SendState } from '../src/sending.ts'
import { wholeText } from '../src/words.ts'
import { EXCHANGE } from './world.ts'

const STATES: readonly (SendState | null)[] = [
  null,
  'sending',
  'waiting',
  'unknown',
  'sent',
  'refused',
  'unsure',
]
const row = (event: SendEvent) =>
  STATES.map(state => {
    const step = sendStep(state, event)
    return step.act === null ? String(step.state) : `${String(step.state)}, ${step.act}`
  })

describe('the table of a message', () => {
  it('is given once, and only when it is clear', () => {
    expect(row({ kind: 'give', clear: null })).toEqual([
      'sending, give',
      'sending',
      'sending, give',
      'unknown',
      'sent',
      'refused',
      'unsure',
    ])
    expect(row({ kind: 'give', clear: 'taken-over' })).toEqual([
      'refused',
      'sending',
      'refused',
      'unknown',
      'sent',
      'refused',
      'unsure',
    ])
  })

  it('ends by what the platform said, however late it says it', () => {
    const answered = (answer: Extract<SendEvent, { kind: 'answered' }>['answer']) =>
      row({ kind: 'answered', answer })
    const rest = ['sent', 'refused', 'unsure']
    expect(answered({ kind: 'sent', id: 'm', place: 'g', topic: null })).toEqual([
      'null',
      'sent',
      'waiting',
      'sent',
      ...rest,
    ])
    expect(answered({ kind: 'refused', reason: '', gone: false })).toEqual([
      'null',
      'refused',
      'waiting',
      'refused',
      ...rest,
    ])
    expect(answered({ kind: 'too-soon', afterMs: 1 })).toEqual([
      'null',
      'waiting',
      'waiting',
      'unknown',
      ...rest,
    ])
    expect(answered({ kind: 'unknown', reason: '' })).toEqual([
      'null',
      'unknown, look',
      'waiting',
      'unknown, look',
      ...rest,
    ])
  })

  it('is looked for after a fall, a few times, and then the person is told', () => {
    expect(row({ kind: 'restarted' })).toEqual([
      'null',
      'unknown, look',
      'waiting',
      'unknown',
      'sent',
      'refused',
      'unsure',
    ])
    const found = { kind: 'found', id: 'm', place: 'g', topic: null } as const
    const rest = ['sent', 'refused', 'unsure']
    expect(row({ kind: 'found', answer: found, looksLeft: 0 })).toEqual([
      'null',
      'sending',
      'waiting',
      'sent',
      ...rest,
    ])
    const looked = (kind: 'not-there' | 'cannot', looksLeft: number) =>
      sendStep('unknown', { kind: 'found', answer: { kind }, looksLeft })
    expect(looked('not-there', 1)).toEqual({ state: 'unknown', act: 'look' })
    expect(looked('not-there', 0)).toEqual({ state: 'unsure', act: 'tell' })
    expect(looked('cannot', 5)).toEqual({ state: 'unsure', act: 'tell' })
  })
})

describe('what has to stand when a message is given', () => {
  const now = '2027-01-01T01:00:00.000Z'
  const by = { session: 'w', unseen: false, now, hourly: 2 }
  const mine = { ...EXCHANGE, home: { kind: 'work', session: 'w' } } as const

  it.each([
    ['nothing', mine, {}, null],
    ['the person has it', { ...mine, state: 'taken' }, {}, 'taken-over'],
    ['it is stopped', { ...mine, state: 'stopped' }, {}, 'stopped'],
    ['it is over', { ...mine, state: 'over' }, {}, 'over'],
    ['another session has it', mine, { session: 'x' }, 'not-yours'],
    ['no session has it', { ...mine, home: null }, {}, 'not-yours'],
    ['words the session has not read', mine, { unseen: true }, 'new-words'],
    ['words not handed over', { ...mine, heard: 1 }, {}, 'new-words'],
    ['words being handed over', { ...mine, handing: 1 }, {}, 'new-words'],
  ] as const)('is held back by %s', (_name, exchange, more, expected) => {
    expect(clearToSend(exchange, { ...by, ...more })).toBe(expected)
  })

  it('counts the messages of the last hour', () => {
    const sentAt = ['2027-01-01T00:00:00.000Z', '2027-01-01T00:30:00.000Z']
    expect(clearToSend({ ...mine, sentAt }, by)).toBeNull()
    expect(clearToSend({ ...mine, sentAt: [...sentAt, '2027-01-01T00:40:00.000Z'] }, by)).toBe(
      'too-many',
    )
  })
})

describe('which exchange a message is of', () => {
  const said = {
    place: { id: 'g/1', name: '', kind: 'group' },
    topic: null,
    from: { id: 'u', name: 'same name', kind: 'colleague' },
  } as const satisfies Pick<Heard, 'place' | 'topic' | 'from'>

  it('goes by the person in private, then by topic, by what is quoted, by who speaks', () => {
    const inPrivate = { ...said, place: { ...said.place, kind: 'private' }, topic: 't' } as const
    expect(threadKey('a', inPrivate, 'q')).toBe('a/private/u')
    expect(threadKey('a', { ...said, topic: 't' }, 'q')).toBe('a/group/g%2F1/topic/t')
    expect(threadKey('a', said, 'q')).toBe('q')
    expect(threadKey('a', said, null)).toBe('a/group/g%2F1/by/u')
  })
  it('never by a name', () => {
    const other = { ...said, from: { ...said.from, id: 'v' } }
    expect(threadKey('a', other, null)).not.toBe(threadKey('a', said, null))
  })
})

describe('the words the program adds', () => {
  const as = { person: '王宁', introduced: false }
  it('says who speaks the first time, and on whose account every time', () => {
    const assistant = wholeText(' 退货的数什么时候能给？ ', {
      ...as,
      about: { speaksAs: 'assistant' },
    })
    expect(assistant).toBe('退货的数什么时候能给？\n（我是王宁的助理，王宁的电脑开着时我才在线。）')
    const again = { ...as, introduced: true }
    expect(wholeText('好', { ...again, about: { speaksAs: 'assistant' } })).toBe('好')
    expect(wholeText('好', { ...again, about: { speaksAs: 'person' } })).toBe(
      '好\n（由王宁的助理代发。）',
    )
  })
})
