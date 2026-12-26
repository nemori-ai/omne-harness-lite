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

type Place = Readonly<{ conversation: string; earlier: string | null; parent: string | null }>

/** Opens 这一段 from a list of two rows; the server then says where it belongs. */
async function opened(place: Place | null, older: string | null = null) {
  const fake = createFakeClient()
  await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(
    listPage([listed(HERE, '这一段'), listed(OTHER, '另一段')]),
  )
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '这一段' }))
  await settle()
  const asked = await fake.next('read-session-place')
  expect(asked.body).toMatchObject({ session: HERE })
  if (place !== null) asked.answer({ outcome: 'succeeded', body: place })
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page([], '1', older) })
  await settle()
  return fake
}

const selected = () =>
  [...document.querySelectorAll('.omne-session-item[aria-current="true"]')].map(
    row => row.textContent,
  )
const header = () => screen.getByRole('region', { name: '对话' }).querySelector('header')!
const back = () => within(header()).queryByRole('button', { name: '回到上级对话' })
const source = () => screen.queryByRole('button', { name: '打开来源会话' })

it('a session that is a row of its own: it is the row selected, with no way up and no source to open', async () => {
  await opened({ conversation: HERE, earlier: null, parent: null })
  expect(selected()).toEqual(['这一段'])
  expect(back()).toBeNull()
  expect(source()).toBeNull()
})

it('until the server says where the session belongs, it selects its own row and draws neither way', async () => {
  await opened(null)
  expect(selected()).toEqual(['这一段'])
  expect(back()).toBeNull()
  expect(source()).toBeNull()
})

it('a session an agent sent out: the row selected is the conversation it belongs to, and the header goes back up to its parent', async () => {
  const fake = await opened({ conversation: OTHER, earlier: null, parent: OTHER })
  expect(selected()).toEqual(['另一段'])
  expect(source()).toBeNull()
  fireEvent.click(back()!)
  await settle()
  expect((await fake.next('read-session-place')).body).toMatchObject({ session: OTHER })
})

it('a session handed off to says so where its own history starts, and opens the session it came from', async () => {
  const fake = await opened({ conversation: HERE, earlier: OTHER, parent: null })
  expect(selected()).toEqual(['这一段'])
  expect(back()).toBeNull()
  expect(source()!.closest('.omne-marker')?.textContent).toContain('这段会话的工作是派发来的')
  fireEvent.click(source()!)
  await settle()
  expect((await fake.next('read-session-place')).body).toMatchObject({ session: OTHER })
})

it('while older history is still to read, the start of the transcript is not the start of the session: no source is drawn', async () => {
  await opened({ conversation: HERE, earlier: OTHER, parent: null }, 'older')
  expect(source()).toBeNull()
})
