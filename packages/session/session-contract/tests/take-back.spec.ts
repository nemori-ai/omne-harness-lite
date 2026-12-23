import { describe, expect, it } from 'vitest'
import {
  foldInputFate,
  runStartInputs,
  takeBackOf,
  wakingInputs,
  type InputId,
  type SessionCommand,
} from '@omne-harness/session-contract'
import {
  creation,
  evidence,
  operationId,
  ordinaryInput,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { decodeEntry } from '../src/entries.ts'
import { open, scene } from './scene.ts'

type Scene = Awaited<ReturnType<typeof open>>

const inputOf = (name: string): InputId => ordinaryInput(name).input
const takeBack = (s: Scene, name: string) => {
  const input = inputOf(name)
  const operation = takeBackOf(s.base.tenant, s.base.session, input)
  return s.commit({ kind: 'takeBackInput', input: { ...s.base, operation, input } })
}
const failureOf = (answer: Awaited<ReturnType<typeof takeBack>>) =>
  'failure' in answer ? answer.failure.kind : 'taken back'

async function handIn(s: Scene, name: string) {
  const { run } = await s.active()
  const { execution } = run.execution
  const fact = {
    kind: 'input-handover' as const,
    execution,
    input: inputOf(name),
    result: { kind: 'accepted' as const, receipt: evidence(`received-${name}`) },
  }
  const operation = operationId(`handover-${name}`)
  succeeded(await s.commit({ kind: 'receive', input: { ...s.base, operation, fact } }), 'hand in')
  return execution
}

const deliver = (s: Scene, execution: string, names: readonly string[], step = 'step-1') =>
  s.commit({
    kind: 'recordMessage',
    input: {
      ...s.base,
      operation: operationId(step),
      participation: {
        execution,
        operation: `agent-${step}`,
        joint: 'delivered',
        written: '1',
        handover: evidence(`handover-${step}`),
      },
      value: {
        inputs: names.map(inputOf),
        source: evidence(`taken-${step}`),
        admission: evidence(`taken-${step}`),
      },
    },
  } as Extract<SessionCommand, { kind: 'recordMessage' }>)

const fateOf = async (s: Scene, name: string) => {
  const rows = s.port.controls.entriesOf(s.base.tenant, s.base.session)
  const read = rows.map(row => decodeEntry(row)).flatMap(entry => ('ok' in entry ? [entry.ok] : []))
  return foldInputFate(inputOf(name), read, 'attended')
}

// Where the words are when a person takes them back (packages/session/SPEC.md「收回」).
describe('taking back words that wait', () => {
  it('works while no Run has them: they start none, and the others stay', async () => {
    const s = await open()
    await s.accept('second')
    await s.accept('third')
    succeeded(await takeBack(s, 'second'), 'take back')
    const work = await s.read()
    expect(work.pending).toEqual([inputOf('first'), inputOf('third')])
    expect(work.takenBack).toEqual([inputOf('second')])
    expect(await fateOf(s, 'second')).toEqual({ kind: 'settled', by: 'cancelled', run: null })
  })

  it('works after they were handed in, until a step takes them; that step then reads its batch again', async () => {
    const s = await open()
    await s.accept('second')
    const execution = await handIn(s, 'second')
    succeeded(await takeBack(s, 'second'), 'take back')
    expect((await s.read()).handed).not.toContain(inputOf('second'))
    const late = await deliver(s, execution, ['first', 'second'])
    expect(late).toMatchObject({ failure: { kind: 'changed' } })
    succeeded(await deliver(s, execution, ['first'], 'step-2'), 'the batch without them')
  })

  it('is refused once a step read them, also before the Run says it took them', async () => {
    const s = await open()
    await s.accept('second')
    const execution = await handIn(s, 'second')
    succeeded(await deliver(s, execution, ['first', 'second']), 'delivered')
    expect((await s.read()).pending).toContain(inputOf('second'))
    expect(failureOf(await takeBack(s, 'second'))).toBe('conflict')
  })

  it('is refused for the words a Run was begun for', async () => {
    const s = await open()
    expect(failureOf(await takeBack(s, 'first'))).toBe('conflict')
  })

  it('is recalled when asked again, and refuses the words of nobody and words never said here alike', async () => {
    const s = await open()
    await s.accept('second')
    const first = succeeded(await takeBack(s, 'second'), 'take back')
    const again = succeeded(await takeBack(s, 'second'), 'again')
    expect(again).toEqual({ ...first, recovered: true })
    expect(failureOf(await takeBack(s, 'never-said'))).toBe('denied')
  })

  it('refuses an operation that is not the take-back of its input', async () => {
    const s = await open()
    await s.accept('second')
    const command = { ...s.base, operation: operationId('else'), input: inputOf('second') }
    const answer = await s.commit({ kind: 'takeBackInput', input: command })
    expect(answer).toMatchObject({ failure: { kind: 'invalid', field: 'operation' } })
  })

  it('leaves an idle session with nothing to start a Run for', async () => {
    const s = scene() as Scene
    await s.create(creation())
    await s.accept('only')
    succeeded(await takeBack(s, 'only'), 'take back')
    const work = await s.read()
    expect(runStartInputs(work)).toEqual([])
    expect(wakingInputs(work)).toEqual([])
    expect(work.takenBack).toBeUndefined()
  })
})
