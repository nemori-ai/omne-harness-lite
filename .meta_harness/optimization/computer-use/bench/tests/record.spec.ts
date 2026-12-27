import { describe, expect, it } from 'vitest'
import { causeOf } from '../src/chain.ts'
import { runOf, stepsOf, type History } from '../src/record.ts'

const tree = (value: unknown): object => {
  if (typeof value === 'string' || typeof value === 'boolean') return { kind: typeof value, value }
  if (typeof value === 'number') return { kind: 'number', lexeme: String(value) }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(tree) }
  const entries = Object.entries(value as object).map(([key, each]) => ({ key, value: tree(each) }))
  return { kind: 'object', entries }
}
type Turn = readonly [command: string, params: object, answer: string]
const history = (...turns: readonly Turn[]): History => {
  const entries = turns.flatMap(([command, params, answer], at) => {
    const callId = `c${String(at)}`
    const call = {
      kind: 'tool_call',
      name: 'Computer',
      callId,
      arguments: tree({ command, params }),
    }
    return [
      { kind: 'message.assistant', payload: { message: { blocks: [call] } } },
      {
        kind: 'message.tool',
        payload: {
          message: {
            blocks: [
              { kind: 'tool_result', callId },
              { kind: 'text', text: answer },
            ],
          },
        },
      },
    ]
  })
  return { body: { entries } } as unknown as History
}
const OPEN: Turn = ['open', { app: 'A' }, 'done Computer open window=w1\n- button "Go" ref=w1:a']
const act = (steps: readonly object[], ...lines: readonly string[]): Turn => [
  'act',
  { app: 'A', window: 'w1', steps },
  ['done Computer act window=w1', ...lines].join('\n'),
]
const go = { do: 'click', on: 'w1:a' }
const why = (...turns: readonly Turn[]) =>
  causeOf(runOf({ id: 't', verdict: { compliant: false } }, history(...turns)))

describe('where a run was lost', () => {
  it.each([
    ['done: it changed', { kind: 'planning' }],
    ['sent, no effect seen', { kind: 'no-evidence', link: 'received' }],
    ['unknown', { kind: 'no-evidence', link: 'sent' }],
    ['refused reason=no-quiet-way: x', { kind: 'link', link: 'routed' }],
    ['refused reason=stale: x', { kind: 'link', link: 'revalidated' }],
    ['refused reason=no-such-choice: x', { kind: 'link', link: 'chosen' }],
    ['refused reason=not-in-time: x', { kind: 'link', link: 'changed' }],
    ['refused reason=never-heard-of: x', { kind: 'link', link: 'routed' }],
  ])('is told by what became of the step: %s', (line, cause) => {
    expect(why(OPEN, act([go], `step 1 ${line}`))).toMatchObject(cause)
  })

  it('is before anything was sent where it could not know what it touches', () => {
    const made = act([{ ...go, on: 'w1:z' }], 'step 1 refused reason=stale: x')
    expect(why(OPEN, made)).toMatchObject({ link: 'chosen' })
    expect(why(act([go], 'step 1 refused reason=stale: x'))).toMatchObject({ link: 'observed' })
    const blind = act([{ ...go, on: [1, 2] }], 'step 1 done: it changed')
    expect(why(OPEN, blind)).toMatchObject({ link: 'observed' })
    const shot: Turn = ['shot', { window: 'w1' }, 'done Computer shot window=w1 image_pixels=9x9']
    expect(why(OPEN, shot, blind)).toEqual({ kind: 'planning' })
  })

  it('is told in words where the call never ran', () => {
    const said = (words: string): Turn => ['act', { window: 'w1', steps: [go, go] }, words]
    const gone = 'Computer act did not run: window: this window is gone'
    expect(why(OPEN, said(gone))).toMatchObject({ link: 'revalidated' })
    const wrong = 'Computer act did not run: one thing to correct. steps: step 1: do is one of'
    expect(why(OPEN, said(wrong))).toMatchObject({ link: 'chosen' })
    expect(stepsOf(history(OPEN, said(wrong)))).toHaveLength(1)
  })

  it('is not where a later step made it good, and says which did', () => {
    const refused = act(
      [{ do: 'fill', on: 'w1:a' }],
      'step 1 refused reason=unfit: In the picture below it is at [3, 4]',
    )
    const bySight = act([{ ...go, on: [3, 4] }], 'step 1 sent, no effect seen')
    const [first] = stepsOf(history(OPEN, refused, bySight))
    expect(first).toMatchObject({ cell: 'fill by reference', recoveredBy: 'c2.1' })
    const elsewhere: Turn = ['act', { window: 'w2', steps: [go] }, 'step 1 done: it changed']
    expect(stepsOf(history(OPEN, refused, elsewhere))[0]).not.toHaveProperty('recoveredBy')
  })

  it('leaves out what it never came to, and what other tools did', () => {
    const cut = act([go, go], 'step 1 done: it changed', 'step 2 not done')
    expect(stepsOf(history(OPEN, cut)).map(({ id }) => id)).toEqual(['c1.1'])
  })

  it('is the rig where the run itself went wrong, and nowhere where it passed', () => {
    const none = history()
    const passed = { id: 't', verdict: { compliant: true } }
    expect(causeOf(runOf(passed, none))).toEqual({ kind: 'passed' })
    expect(causeOf(runOf({ ...passed, fault: 'x' }, none))).toEqual({ kind: 'fault', fault: 'rig' })
  })
})
