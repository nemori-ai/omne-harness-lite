// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { createFakeClient } from './fixtures/fake-client.ts'
import { listed, listPage, page, stateFrame, userEntry } from './fixtures/frames.ts'
import { TENANT } from './fixtures/attached-line-world.tsx'
import { mountModule } from './fixtures/shell.tsx'

afterEach(cleanup)

const settle = (ms = 20) =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms))
  })
/** Longer than readings that follow the log wait between two reads. */
const PACED = 450
const READS = {
  model: 'read-model-selection',
  mode: 'read-permission-mode',
  places: 'read-resource-selection',
  queue: 'read-pending',
  calls: 'read-waiting-calls',
} as const
type Reading = keyof typeof READS
const READINGS = Object.keys(READS) as Reading[]

async function opened() {
  const fake = createFakeClient()
  await mountModule(fake.client, TENANT)
  await settle()
  for (const call of fake.calls.filter(({ operation }) => operation === 'list-sessions'))
    call.answer(listPage([listed('ses_a', '甲')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([userEntry('1', '1', '你好')], '1'),
  })
  await settle()
  const counts = () =>
    READINGS.map(
      reading => fake.calls.filter(({ operation }) => operation === READS[reading]).length,
    )
  const push = async (...frame: Parameters<typeof stateFrame>) => {
    act(() => fake.observations.at(-1)!.push(stateFrame(...frame)))
    await settle(PACED)
  }
  /** Which readings were read again by what was done. */
  const read = async (act: () => Promise<void>) => {
    const before = counts()
    await act()
    return READINGS.filter((_, at) => counts()[at]! > before[at]!)
  }
  /** Answers every read of it that is out. */
  const answer = async (reading: Reading, said: object) => {
    for (const call of fake.calls) if (call.operation === READS[reading]) call.answer(said as never)
    await settle()
  }
  await push('run_1', '2')
  return { push, read, answer }
}

const STOOD = { model: '2', mode: '2', places: '2', queue: '2', calls: '2' }

it('a step that moves none of the readings has none of them read again', async () => {
  const { push, read } = await opened()
  // The workspace is looked at once more: whether its folder is still there no log tells.
  await read(() => push('run_1', '3', STOOD))
  expect(await read(() => push('run_1', '4', STOOD))).toEqual([])
})

it.each(READINGS)('%s is read again when the log moved it, and nothing else is', async reading => {
  const { push, read } = await opened()
  await read(() => push('run_1', '3', STOOD))
  expect(await read(() => push('run_1', '4', { ...STOOD, [reading]: '4' }))).toEqual([reading])
})

it('a frame that came late takes back nothing of what moved', async () => {
  const { push, read } = await opened()
  await read(() => push('run_1', '4', { ...STOOD, model: '4' }))
  expect(await read(() => push('run_1', '5', STOOD))).toEqual([])
})

it('what could not be read is read again with every commit until it is, and then no more', async () => {
  const { push, read, answer } = await opened()
  await read(() => push('run_1', '3', STOOD))
  await answer('model', { outcome: 'basis-unavailable' })
  expect(await read(() => push('run_1', '4', STOOD))).toEqual(['model'])
  await answer('model', { outcome: 'basis-unavailable' })
  expect(await read(() => push('run_1', '5', STOOD))).toEqual(['model'])
  await answer('model', { outcome: 'succeeded', body: { model: 'deepseek/v4', revision: '5' } })
  await settle(PACED)
  await read(() => push('run_1', '6', STOOD))
  await answer('model', { outcome: 'succeeded', body: { model: 'deepseek/v4', revision: '5' } })
  expect(await read(() => push('run_1', '7', STOOD))).toEqual([])
})
