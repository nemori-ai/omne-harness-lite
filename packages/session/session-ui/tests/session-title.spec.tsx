// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { createFakeClient } from './fixtures/fake-client.ts'
import { listed, listPage, page } from './fixtures/frames.ts'
import { mountModule } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const HERE = 'a'.repeat(64)
const OTHER = 'b'.repeat(64)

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

type Fake = ReturnType<typeof createFakeClient>
const PLACE = { conversation: HERE, earlier: null, parent: null }

/** Opens 这一段 from a list of two rows. */
async function opened(place: Record<string, unknown> = PLACE, rows = [listed(HERE, '这一段')]) {
  const fake = createFakeClient()
  await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([...rows, listed(OTHER, '另一段')]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: rows[0]?.title ?? '新会话' }))
  await settle()
  ;(await fake.next('read-session-place')).answer({ outcome: 'succeeded', body: place })
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page([], '1', null) })
  await settle()
  return fake
}

const header = () => screen.getByRole('region', { name: '对话' }).querySelector('header')!
const title = () => header().querySelector('h2')!
const more = () => within(header()).getByRole('button', { name: '更多' })
const field = () => within(header()).queryByRole('textbox', { name: '会话标题' })

async function asked(): Promise<HTMLInputElement> {
  fireEvent.pointerDown(more(), { button: 0, ctrlKey: false })
  await settle()
  fireEvent.click(screen.getByRole('menuitem', { name: '改标题' }))
  await settle()
  return field() as HTMLInputElement
}

const typed = (input: HTMLInputElement, text: string) =>
  fireEvent.change(input, { target: { value: text } })

const renames = (fake: Fake) => fake.calls.filter(call => call.operation === 'rename-session')

async function renamed(fake: Fake, body: unknown) {
  const call = await fake.next('rename-session')
  call.answer(body)
  await settle()
  return call
}

it('puts the title in a field from the menu, with the title as it stands selected and the limit of a name', async () => {
  await opened()
  expect(title().textContent).toBe('这一段')
  expect(field()).toBeNull()
  const input = await asked()
  expect(input.value).toBe('这一段')
  expect(input.maxLength).toBe(80)
  expect(document.activeElement).toBe(input)
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 3])
})

it('Enter sends the name folded under a control identity, puts the title back and reads the list again', async () => {
  const fake = await opened()
  const input = await asked()
  typed(input, '  发布前  的\t检查 ')
  fireEvent.keyDown(input, { key: 'Enter' })
  await settle()
  expect(field()).toBeNull()
  const call = await renamed(fake, {
    outcome: 'succeeded',
    body: { controlId: 'c', title: '发布前 的 检查' },
  })
  expect(call.body).toMatchObject({
    session: HERE,
    controlId: expect.stringMatching(/\S/u),
    title: '发布前 的 检查',
  })
  ;(await fake.next('list-sessions')).answer(
    listPage([listed(HERE, '发布前 的 检查'), listed(OTHER, '另一段')]),
  )
  await settle()
  expect(title().textContent).toBe('发布前 的 检查')
  expect(screen.getByRole('button', { name: '发布前 的 检查' })).toBeDefined()
})

it('leaving the field gives the name too', async () => {
  const fake = await opened()
  const input = await asked()
  typed(input, '新名字')
  fireEvent.blur(input)
  await settle()
  expect((await fake.next('rename-session')).body).toMatchObject({ title: '新名字' })
})

it('an emptied field takes the name away', async () => {
  const fake = await opened()
  const input = await asked()
  typed(input, '   ')
  fireEvent.keyDown(input, { key: 'Enter' })
  await settle()
  expect((await fake.next('rename-session')).body).toMatchObject({ title: '' })
})

it('Escape, and a name that is the title as it stood, send nothing; the focus goes back to the menu button', async () => {
  const fake = await opened()
  const escaped = await asked()
  typed(escaped, '半截')
  fireEvent.keyDown(escaped, { key: 'Escape' })
  await settle()
  expect(field()).toBeNull()
  expect(title().textContent).toBe('这一段')
  expect(document.activeElement).toBe(more())
  const same = await asked()
  typed(same, ' 这一段 ')
  fireEvent.keyDown(same, { key: 'Enter' })
  await settle()
  expect(field()).toBeNull()
  expect(renames(fake)).toEqual([])
})

it('does not take the Enter that ends a composition as the end of the name', async () => {
  const fake = await opened()
  const input = await asked()
  typed(input, '发布')
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  await settle()
  expect(field()).not.toBeNull()
  expect(renames(fake)).toEqual([])
})

it.each([
  ['invalid', '标题没有改成：最多 80 个字符。'],
  ['conflict', '标题没有改成：'],
  ['unknown', '标题没有改成：'],
] as const)('a rename answered %s says so once and leaves the title', async (outcome, words) => {
  const fake = await opened()
  const input = await asked()
  typed(input, '新名字')
  fireEvent.keyDown(input, { key: 'Enter' })
  await settle()
  await renamed(fake, outcome === 'unknown' ? { outcome } : { outcome, body: {} })
  expect(within(header()).getByRole('status').textContent).toContain(words)
  expect(title().textContent).toBe('这一段')
})

it('a session no row of the list names shows the title its place carries, and takes a name the same way', async () => {
  const UNLISTED = 'c'.repeat(64)
  const fake = await opened({ conversation: HERE, earlier: null, parent: UNLISTED })
  fireEvent.click(within(header()).getByRole('button', { name: '回到上级对话' }))
  await settle()
  const place = await fake.next('read-session-place')
  expect(place.body).toMatchObject({ session: UNLISTED })
  expect(title().textContent).toBe('新会话')
  place.answer({
    outcome: 'succeeded',
    body: { conversation: UNLISTED, earlier: null, parent: null, title: '查清构建为什么慢' },
  })
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page([], '1', null) })
  await settle()
  expect(title().textContent).toBe('查清构建为什么慢')
  const input = await asked()
  expect(input.value).toBe('查清构建为什么慢')
  typed(input, '构建慢')
  fireEvent.keyDown(input, { key: 'Enter' })
  await settle()
  expect((await fake.next('rename-session')).body).toMatchObject({
    session: UNLISTED,
    title: '构建慢',
  })
})
