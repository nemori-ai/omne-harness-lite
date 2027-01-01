import type { ImExchanges } from '@omne-harness/im-contract'
import { expect, it } from 'vitest'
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
