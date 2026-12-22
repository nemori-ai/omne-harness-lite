// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ProseProps } from '@omne-harness/ui-kit'
import { createFakeClient } from './fixtures/fake-client.ts'
import {
  assistantEntry,
  deltaTree,
  listed,
  listPage,
  page,
  snapshotTree,
  stateFrame,
  userEntry,
} from './fixtures/frames.ts'
import { mountModule } from './fixtures/shell.tsx'

const drawn = vi.hoisted(() => [] as string[])

vi.mock('@omne-harness/ui-kit', async original => {
  const kit = await original<typeof import('@omne-harness/ui-kit')>()
  return {
    ...kit,
    Prose: (props: ProseProps) => {
      drawn.push(props.text)
      return <kit.Prose {...props} />
    },
  }
})

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

it('回复在写时，每来一帧只重画正在写的那一段；已落定的一段也不重画', async () => {
  const fake = createFakeClient()
  await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_main', '会话')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '会话' }))
  await settle()
  const settled = Array.from({ length: 40 }, (_, i) =>
    i % 2 === 0
      ? userEntry(`${i + 1}`, `${i + 1}`, `问第 ${i} 句`, `msg_${i}`)
      : assistantEntry(`${i + 1}`, `${i + 1}`, `答第 ${i} 句`),
  )
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page(settled, '40') })
  await settle()
  const observation = fake.observations[0]!
  act(() => {
    observation.push(stateFrame('run_1', '41'))
    observation.push({
      kind: 'snapshot',
      projection: 'model-output-v1',
      value: snapshotTree('1', '1', [['0', '开始']]),
    })
  })
  await settle()
  expect(drawn).toContain('答第 1 句')
  drawn.length = 0
  for (let frame = 1; frame <= 5; frame += 1) {
    act(() =>
      observation.push({
        kind: 'delta',
        projection: 'model-output-v1',
        value: deltaTree(
          { cursor: `${frame}`, revision: `${frame}` },
          `${frame + 1}`,
          `${frame + 1}`,
          [['0', `第 ${frame} 帧`]],
        ),
      }),
    )
    await settle()
  }
  expect(document.querySelector('.omne-conversation')?.textContent).toContain('第 5 帧')
  expect(drawn.filter(text => text.startsWith('答第') || text.startsWith('问第'))).toEqual([])
})
