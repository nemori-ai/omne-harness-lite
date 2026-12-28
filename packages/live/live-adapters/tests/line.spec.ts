import { describe, expect, it } from 'vitest'
import { LINE_KINDS, LINE_START, lineAfter, type LineEntry, type LineSaid } from '../src/index.ts'

const FRONT = 'ses_front'
const e = (kind: string, payload: unknown): LineEntry => ({ id: 'e', kind, payload })
const text = (words: string, toHuman = true) => ({
  kind: 'text',
  text: words,
  visibility: { toHuman, toModel: true },
})
const asks = (errand: string, front = FRONT) =>
  e('intake.routed', {
    input: `in-${errand}`,
    source: { name: 'live.errand', entry: 'trusted' },
    said: { call: 'c1', front, errand },
  })
const starts = (...errands: string[]) =>
  e('run.started', { run: 'r', initial: errands.map(each => `in-${each}`) })
const takes = (...errands: string[]) =>
  e('run.batch-taken', { run: 'r', batch: { ordered: errands.map(each => `in-${each}`) } })
const says = (words: string, ...more: unknown[]) =>
  e('message.assistant', { message: { blocks: [text(words), ...more] } })
const CALL = { kind: 'tool_call', name: 'Read' }
const THOUGHT = { kind: 'thinking', text: 'hm' }
const ends = (outcome: string) => e('run.terminal', { terminal: { run: 'r', outcome } })

function told(entries: readonly LineEntry[], front = FRONT): readonly LineSaid[] {
  let state = LINE_START
  return entries.flatMap(entry => {
    const step = lineAfter(state, front, entry)
    state = step.state
    return step.said === null ? [] : [step.said]
  })
}
const settled = (entries: readonly LineEntry[]) => told(entries).map(({ settles }) => settles)

describe('what a session says while a call is open', () => {
  it('speaks the reply of a round, and only tells what is said while it works; a thought is not told', () => {
    const entries = [
      starts(),
      says('looking', CALL),
      says('', CALL),
      says('done', THOUGHT),
      ends('completed'),
    ]
    expect(told(entries)).toEqual([
      { text: 'looking', speak: false, settles: [] },
      { text: 'done', speak: true, settles: [] },
    ])
  })

  it('tells what a person types there, and nothing of what a part of the system sends', () => {
    const user = e('message.user', { message: { blocks: [text('and the tests')] } })
    const from = (entry: string) => e('intake.routed', { input: 'i', source: { name: 's', entry } })
    expect(told([user, from('login')])).toEqual([
      { text: 'The person typed in the session: and the tests', speak: false, settles: [] },
    ])
    expect(told([user, from('trusted'), from('login')])).toEqual([])
  })

  it('a reply settles the errands taken before it, not one that came later', () => {
    const entries = [
      asks('a'),
      starts('a'),
      takes('a'),
      asks('b'),
      says('a is done'),
      takes('b'),
      says('b is done'),
    ]
    expect(settled(entries)).toEqual([['a'], ['b']])
  })

  it('an errand of another call is not one of this call', () => {
    expect(settled([asks('a', 'ses_other'), starts('a'), takes('a'), says('done')])).toEqual([[]])
  })

  it.each([
    ['cancelled', 'stopped', ['a']],
    ['failed', 'failed', ['a']],
  ])('a round %s before it took its errand is the end of it', (outcome, word, settles) => {
    const [said] = told([asks('a'), starts('a'), ends(outcome)])
    expect(said).toMatchObject({ speak: false, settles })
    expect(said?.text).toContain(word)
  })

  it('a round that ends without a word is told; one that replied is not', () => {
    expect(told([starts(), ends('completed')])).toHaveLength(1)
    expect(told([starts(), says('yes'), ends('completed')])).toHaveLength(1)
  })

  it('work that goes on in the next session keeps its errands; work that does not go on is the end of them', () => {
    const handed = [asks('a'), starts('a'), takes('a'), ends('handed-off')]
    const opened = (goesOn: unknown) => e('session.opened', { ordinal: 2, after: 'r', goesOn })
    expect(settled([...handed, opened({ input: 'baton' }), starts(), says('done')])).toEqual([
      ['a'],
    ])
    expect(settled([...handed, opened(null)])).toEqual([['a']])
  })

  it.each([
    e('intake.taken-back', { input: 'in-a' }),
    e('intake.dropped', { input: 'in-a' }),
    e('intake.released', { inputs: ['in-a'] }),
  ])('an errand that left the session is settled: $kind', gone => {
    expect(settled([asks('a'), gone, starts(), ends('completed')])).toEqual([['a'], []])
  })

  it('in every order of a short history an errand is settled once, exactly when it is answered or its round ends without', () => {
    const steps = ['ask', 'start', 'take', 'work', 'reply', 'completed', 'cancelled', 'failed']
    const bad: string[][] = []
    const walk = (path: string[], left: number) => {
      const entries: LineEntry[] = []
      const wanted: string[][] = []
      const at = new Map<string, 'waits' | 'begun' | 'taken'>()
      let run = false
      let named = 0
      for (const step of path) {
        const open = [...at.keys()]
        const over = (which: (each: string) => boolean) => {
          const gone = open.filter(which)
          for (const each of gone) at.delete(each)
          if (gone.length > 0) wanted.push(gone)
        }
        if (step === 'ask') {
          at.set(`${(named += 1)}`, 'waits')
          entries.push(asks(`${named}`))
        } else if (step === 'start') {
          if (run) return
          run = true
          for (const each of open) at.set(each, 'begun')
          entries.push(starts(...open))
        } else {
          if (!run) return
          if (step === 'take') {
            for (const each of open) at.set(each, 'taken')
            entries.push(takes(...open))
          } else if (step === 'work') entries.push(says('x', CALL))
          else if (step === 'reply') {
            over(each => at.get(each) === 'taken')
            entries.push(says('x'))
          } else {
            over(
              each =>
                at.get(each) === 'taken' || (step !== 'completed' && at.get(each) === 'begun'),
            )
            run = false
            entries.push(ends(step))
          }
        }
      }
      const seen = settled(entries).filter(each => each.length > 0)
      if (JSON.stringify(seen) !== JSON.stringify(wanted)) bad.push(path)
      if (left > 0) for (const step of steps) walk([...path, step], left - 1)
    }
    walk([], 6)
    expect(bad).toEqual([])
  })
})

it('reads of a session exactly the kinds of entries that change what the front is told', () => {
  expect(LINE_KINDS).toEqual([
    'message.user',
    'message.assistant',
    'intake.routed',
    'intake.released',
    'intake.dropped',
    'intake.taken-back',
    'run.started',
    'run.batch-taken',
    'run.terminal',
    'session.opened',
  ])
})
