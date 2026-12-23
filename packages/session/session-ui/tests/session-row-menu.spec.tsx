// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { createFakeClient } from './fixtures/fake-client.ts'
import { listed, listPage, page } from './fixtures/frames.ts'
import { mountModule } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const C = 'c'.repeat(64)

beforeAll(() => {
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    scrollIntoView: () => undefined,
  })
})
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const pinned = (session: string, title: string) => ({ ...listed(session, title), pinned: true })

async function shown(rows = [pinned(A, '甲'), listed(B, '乙'), listed(C, '丙')]) {
  const fake = createFakeClient()
  await mountModule(fake.client, TENANT)
  const read = await fake.next('list-sessions')
  read.answer(listPage(rows))
  await settle()
  return { fake, read }
}

// An open menu hides the page behind it from readers.
const list = () => screen.getByRole('navigation', { name: '会话列表', hidden: true })
const row = (title: string) =>
  within(list()).getByText(title).closest<HTMLElement>('.omne-session-item')!
const items = () => screen.queryAllByRole('menuitem').map(item => item.textContent)

async function asked(title: string): Promise<void> {
  row(title).focus()
  fireEvent.contextMenu(row(title))
  await settle()
}

async function chose(name: string): Promise<void> {
  fireEvent.click(screen.getByRole('menuitem', { name }))
  await settle()
}

it('asks for the pinned sessions first and marks them in the list', async () => {
  const { read } = await shown()
  expect(read.body).toMatchObject({ conversations: true, pinnedFirst: true })
  expect(screen.getByRole('button', { name: /甲.*已置顶/u })).toBe(row('甲'))
  expect(row('乙').textContent).not.toContain('已置顶')
})

it('opens on a row without opening its session, and Escape gives the focus back to the row', async () => {
  const { fake } = await shown()
  await asked('乙')
  expect(items()).toEqual(['置顶', '改标题', '归档'])
  expect(row('乙').dataset['asked']).toBe('true')
  expect(fake.calls.some(call => call.operation === 'read-history')).toBe(false)
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
  await settle()
  expect(items()).toEqual([])
  expect(document.activeElement).toBe(row('乙'))
  expect(row('乙').dataset['asked']).toBeUndefined()
})

it('pins a session, lets a pinned one go, and reads the list again after each', async () => {
  const { fake } = await shown()
  await asked('乙')
  await chose('置顶')
  const pin = await fake.next('pin-session')
  expect(pin.body).toMatchObject({ session: B, pinned: true })
  pin.answer({ outcome: 'succeeded', body: { controlId: 'c', pinned: true } })
  await settle()
  ;(await fake.next('list-sessions')).answer(
    listPage([pinned(B, '乙'), pinned(A, '甲'), listed(C, '丙')]),
  )
  await settle()
  expect([...list().querySelectorAll('.omne-session-item-title')].map(n => n.textContent)).toEqual([
    '乙',
    '甲',
    '丙',
  ])
  expect(document.activeElement).toBe(row('乙'))
  await asked('甲')
  expect(items()).toEqual(['取消置顶', '改标题', '归档'])
  await chose('取消置顶')
  expect((await fake.next('pin-session')).body).toMatchObject({ session: A, pinned: false })
})

it('says under the row why a pin did not take, and stops saying it at the next menu', async () => {
  const { fake } = await shown()
  await asked('乙')
  await chose('置顶')
  ;(await fake.next('pin-session')).answer({ outcome: 'unknown' })
  await settle()
  const said = within(list()).getByRole('status')
  expect(said.textContent).toMatch(/^没有置顶：./u)
  expect(said.previousElementSibling).toBe(row('乙').closest('li'))
  await asked('丙')
  expect(within(list()).queryByText(/没有置顶/u)).toBeNull()
})

it('renames in the row itself; the focus goes to the field, then back to the row', async () => {
  const { fake } = await shown()
  await asked('乙')
  await chose('改标题')
  const field = within(list()).getByRole<HTMLInputElement>('textbox', { name: '会话标题' })
  expect(document.activeElement).toBe(field)
  expect(field.value).toBe('乙')
  fireEvent.change(field, { target: { value: '新名字' } })
  fireEvent.keyDown(field, { key: 'Enter' })
  await settle()
  expect((await fake.next('rename-session')).body).toMatchObject({ session: B, title: '新名字' })
  expect(within(list()).queryByRole('textbox')).toBeNull()
  expect(document.activeElement).toBe(row('乙'))
})

it('Escape in the field gives the name up and sends nothing', async () => {
  const { fake } = await shown()
  await asked('乙')
  await chose('改标题')
  fireEvent.keyDown(within(list()).getByRole('textbox'), { key: 'Escape' })
  await settle()
  expect(fake.calls.some(call => call.operation === 'rename-session')).toBe(false)
  expect(document.activeElement).toBe(row('乙'))
})

it('archives, and says what was withdrawn where the row was', async () => {
  const { fake } = await shown()
  await asked('乙')
  await chose('归档')
  const archive = await fake.next('archive-session')
  expect(archive.body).toMatchObject({ session: B })
  archive.answer({
    outcome: 'succeeded',
    body: { kind: 'archived', controlId: 'c', runs: 1, backgroundCalls: 0 },
  })
  await settle()
  ;(await fake.next('list-sessions')).answer(listPage([pinned(A, '甲'), listed(C, '丙')]))
  await settle()
  const said = within(list()).getByRole('status')
  expect(said.previousElementSibling).toBe(row('甲').closest('li'))
  expect(said.nextElementSibling).toBe(row('丙').closest('li'))
})

it('gives the heading of an open session the same verbs, pinned as the list says', async () => {
  const { fake } = await shown()
  fireEvent.click(row('甲'))
  await settle()
  ;(await fake.next('read-session-place')).answer({
    outcome: 'succeeded',
    body: { conversation: A, earlier: null, parent: null },
  })
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page([], '1', null) })
  await settle()
  const header = screen.getByRole('region', { name: '对话' }).querySelector('header')!
  fireEvent.pointerDown(within(header).getByRole('button', { name: '更多' }), { button: 0 })
  await settle()
  expect(items().slice(-3)).toEqual(['取消置顶', '改标题', '归档'])
})
