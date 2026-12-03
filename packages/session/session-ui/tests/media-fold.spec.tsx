// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { createFakeClient } from './fixtures/fake-client.ts'
import { listed, listPage, messageEntry, page } from './fixtures/frames.ts'
import { mountModule } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const SESSION = 'ses_main'
const visibility = { toHuman: true, toModel: true }

type Block = Parameters<typeof messageEntry>[3][number]

afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const picture = (id: string): Block => ({
  kind: 'image',
  id,
  visibility,
  ref: { storage: 'local', key: id, mediaType: 'image/png', bytes: '9', digest: `sha256:${id}` },
})
const words = (id: string): Block => ({ kind: 'text', id, visibility, text: '画好了。' })

const entryOf = (blocks: readonly Block[]) =>
  messageEntry('1', '1', 'assistant', [words('t1'), ...blocks])

async function opened(blocks: readonly Block[]): Promise<void> {
  const fake = createFakeClient()
  await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed(SESSION, '会话')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '会话' }))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page([entryOf(blocks)], '1'),
  })
  await settle()
}

const pile = () => document.querySelector<HTMLElement>('.omne-media-pile')
const stage = () => document.querySelector<HTMLElement>('.omne-media-pile-stage')
const count = () => document.querySelector('.omne-media-pile-count')?.textContent

it('一条消息里连着几张图时收成一叠：最上那张露全，计数在旁边的药丸里', async () => {
  await opened([picture('blk_a'), picture('blk_b'), picture('blk_c')])
  expect(pile()).not.toBeNull()
  expect(stage()?.dataset['count']).toBe('3')
  expect(document.querySelectorAll('.omne-media-pile-card')).toHaveLength(3)
  expect(count()).toBe('3')
  expect(screen.getByRole('button', { name: '展开这 3 张图' })).toBeTruthy()
})

it('展开是每一张原样，收起回到一叠', async () => {
  await opened([picture('blk_a'), picture('blk_b'), picture('blk_c')])
  fireEvent.click(screen.getByRole('button', { name: '展开这 3 张图' }))
  await settle()
  expect(document.querySelectorAll('.omne-media-pile-open .omne-placeholder')).toHaveLength(3)
  fireEvent.click(screen.getByRole('button', { name: '收起这 3 张图' }))
  await settle()
  expect(stage()?.dataset['count']).toBe('3')
})

it('左右键原地翻看，计数写成第几张', async () => {
  await opened([picture('blk_a'), picture('blk_b'), picture('blk_c')])
  fireEvent.keyDown(stage()!, { key: 'ArrowRight' })
  await settle()
  expect(count()).toBe('2/3')
})

it('只有一张图时不收，照着原样放', async () => {
  await opened([picture('blk_a')])
  expect(pile()).toBeNull()
  expect(document.querySelectorAll('.omne-placeholder')).toHaveLength(1)
})

it('多于四张时只挂四张，计数是总数', async () => {
  await opened(['a', 'b', 'c', 'd', 'e'].map(id => picture(`blk_${id}`)))
  expect(document.querySelectorAll('.omne-media-pile-card')).toHaveLength(4)
  expect(count()).toBe('5')
})
