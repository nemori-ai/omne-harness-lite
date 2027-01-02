import type { ImExchanges } from '@omne-harness/im-contract'
import { describe, expect, it } from 'vitest'
import { answerText, askingExecutor } from '../src/asking.ts'
import { attachIm, bindIm } from '../src/port.ts'
import { PREVIEW, SESSION, TENANT } from './world.ts'

const QUESTION = '小李问退货的数能不能周五给，答应吗？'
const PARAMS = { question: QUESTION, options: ['能，周五', '不能，下周一'] }

function asking(preview: unknown = { kind: 'done', value: { ...PREVIEW, answers: '周五能给吗' } }) {
  const im = { preview: async () => preview } as unknown as ImExchanges
  const context = { signal: new AbortController().signal }
  const bound = bindIm({
    tenant: TENANT,
    call: 'call-1',
    im: () => im,
    context: async () => ({ tenant: TENANT, session: SESSION }),
  })
  attachIm({ context, limits: {}, finish: async () => {} } as never, bound)
  return askingExecutor.initial({ command: 'ask', params: PARAMS }, null, context as never)
}
async function suspended() {
  const asked = await asking()
  if (!('ok' in asked) || asked.ok.kind !== 'suspended') throw new Error('it does not wait')
  return asked.ok
}
const resumes = async (response: unknown) => {
  const { state: checkpoint } = await suspended()
  const given = { checkpoint, response } as never
  const ended = await askingExecutor.resume(given, null, {} as never)
  return 'ok' in ended && ended.ok.kind === 'completed' ? ended.ok.value : ended
}
const answer = (given: object) => ({
  kind: 'answer',
  value: { answers: [{ cardId: 'question', ...given }] },
})

it('asks on one card that is whole by itself, may be answered outside, and leaves room to answer oneself', async () => {
  const { wait } = await suspended()
  const text = JSON.stringify(wait.request)
  for (const part of [QUESTION, '周五能给吗', 'answerableOutside', '能，周五', '我自己跟他说'])
    expect(text).toContain(part)
})

it('brings back what was picked or written, for the agent to tell on', async () => {
  expect(await resumes(answer({ kind: 'selection', optionId: 'choice-2' }))).toContain(
    '"不能，下周一"',
  )
  expect(await resumes(answer({ kind: 'text', text: '先说尽量' }))).toContain('"先说尽量"')
  expect(await resumes(answer({ kind: 'selection', optionId: 'mine' }))).toContain(
    'say nothing more about it',
  )
})

it('says that nobody answered where nobody did, and takes nothing else for an answer', async () => {
  expect(await resumes(answer({ kind: 'no-answer' }))).toContain('did not answer')
  expect(await resumes({ kind: 'closed' })).toContain('did not answer')
  for (const given of [
    answer({ kind: 'selection', optionId: 'choice-9' }),
    { kind: 'answer', value: { answers: [] } },
  ])
    expect(await resumes(given)).toMatchObject({ failure: { kind: 'fault' } })
  const given = { checkpoint: new Uint8Array([1]), response: answer({ kind: 'no-answer' }) }
  expect(await askingExecutor.resume(given as never, null, {} as never)).toMatchObject({
    failure: { kind: 'fault' },
  })
  expect(answerText({ question: 'q', options: [] }, { kind: 'closed' } as never)).toContain('not')
})

it('puts up no card where this conversation answers nobody, or that cannot be told', async () => {
  const nobody = await asking({ kind: 'refused', reason: { kind: 'answers-nobody' } })
  expect(nobody).toMatchObject({ failure: { kind: 'closed' } })
  expect(await asking({ kind: 'unavailable' })).toMatchObject({ failure: { kind: 'fault' } })
})

describe('something a colleague wants made', () => {
  const WORK = { question: '小李要一张退货表，做吗？', work: '按仓列出退货件数的表' }
  function working(
    place: unknown = { kind: 'done', value: 'copy' },
    started: unknown = { kind: 'done', value: 'started' },
  ) {
    const starts: unknown[] = []
    const im = {
      preview: async () => ({
        kind: 'done',
        value: { ...PREVIEW, answers: '能给张表吗', by: '小李' },
      }),
      placeOf: async () => place,
      start: async (...given: unknown[]) => (starts.push(given), started),
    } as unknown as ImExchanges
    const context = { signal: new AbortController().signal } as never
    const bound = bindIm({
      tenant: TENANT,
      call: 'call-1',
      im: () => im,
      context: async () => ({ tenant: TENANT, session: SESSION }),
    })
    attachIm({ context, limits: {}, finish: async () => {} } as never, bound)
    const asks = (params: object = WORK) =>
      askingExecutor.initial({ command: 'ask', params } as never, null, context)
    const answered = async (response: unknown) => {
      const asked = await asks()
      if (!('ok' in asked) || asked.ok.kind !== 'suspended') throw new Error('it does not wait')
      const given = { checkpoint: asked.ok.state, response } as never
      const ended = await askingExecutor.resume(given, null, context)
      return 'ok' in ended && ended.ok.kind === 'completed' ? ended.ok.value : ended
    }
    return { asks, answered, starts }
  }

  it('is put to the person with what it is and that they see it first, and is started by their pick alone', async () => {
    const { asks, answered, starts } = working()
    const card = JSON.stringify(await asks())
    for (const part of [
      WORK.question,
      WORK.work,
      '能给张表吗',
      '开工',
      '做完先给你看',
      '不做',
      '我自己跟他说',
    ])
      expect(card).toContain(part)
    for (const [given, says] of [
      [answer({ kind: 'selection', optionId: 'no' }), 'do not want it made'],
      [answer({ kind: 'selection', optionId: 'mine' }), 'say nothing more'],
      [answer({ kind: 'text', text: '可以，只给总数' }), 'Nothing was started by that'],
      [answer({ kind: 'no-answer' }), 'did not answer'],
      [{ kind: 'closed' }, 'did not answer'],
    ] as const)
      expect(await answered(given)).toContain(says)
    expect(await answered(answer({ kind: 'selection', optionId: 'choice-1' }))).toMatchObject({
      failure: { kind: 'fault' },
    })
    expect(starts).toEqual([])
    expect(await answered(answer({ kind: 'selection', optionId: 'start' }))).toContain(
      'The user let it be made',
    )
    expect(starts).toEqual([
      [
        TENANT,
        {
          id: 'call-1',
          session: SESSION,
          wanted: WORK.work,
          quoted: { by: '小李', text: '能给张表吗' },
        },
      ],
    ])
  })

  it('says where it is made: in a copy, or right in the workspace, and then that nobody answers by themselves meanwhile', async () => {
    const copy = JSON.stringify(await working().asks())
    expect(copy).toContain('一份副本')
    expect(copy).not.toContain('不自己回')
    const there = JSON.stringify(await working({ kind: 'done', value: 'workspace' }).asks())
    expect(there).toContain('直接在这个工作区里做')
    expect(there).toContain('不自己回')
  })

  it('cannot be started where there is no place to make it, and the card says that the person has to see to it', async () => {
    const { asks, answered, starts } = working({ kind: 'done', value: 'none' })
    const card = JSON.stringify(await asks())
    expect(card).toContain('请你自己安排')
    expect(card).not.toContain('开工')
    expect(await answered(answer({ kind: 'selection', optionId: 'start' }))).toMatchObject({
      failure: { kind: 'fault' },
    })
    expect(starts).toEqual([])
  })

  it('has no answers of its own to pick from, and says what kept it from being asked or started', async () => {
    expect(await working().asks({ ...WORK, options: ['好'] })).toMatchObject({
      failure: { kind: 'invalid', problems: [{ at: 'options' }] },
    })
    const nobody = { kind: 'refused', reason: { kind: 'answers-nobody' } }
    expect(await working(nobody).asks()).toMatchObject({ failure: { kind: 'closed' } })
    expect(await working({ kind: 'unavailable' }).asks()).toMatchObject({
      failure: { kind: 'fault' },
    })
    const start = answer({ kind: 'selection', optionId: 'start' })
    const there = { kind: 'done', value: 'copy' }
    expect(await working(there, { kind: 'unavailable' }).answered(start)).toMatchObject({
      failure: { kind: 'fault' },
    })
    const gone = { kind: 'refused', reason: { kind: 'no-place' } }
    expect(await working(there, gone).answered(start)).toMatchObject({
      failure: { kind: 'closed' },
    })
  })
})
