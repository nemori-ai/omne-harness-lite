// @vitest-environment happy-dom
import type { StockedPluginView } from '@omne-harness/plugin-protocol'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { StockSection } from '../src/view/stock-section.tsx'
import {
  stockOf,
  type StockFace,
  type StockInstallAsked,
  type StockInstalled,
  type StockRead,
} from '../src/view/stock.ts'
import { stubAnimation } from './support/dom-stubs.ts'

beforeAll(stubAnimation)
afterEach(cleanup)

const VIEW: StockedPluginView = {
  name: 'excalidraw-view',
  summary: '看 Excalidraw 的图',
  version: 'sha256:carried',
  standing: 'absent',
  places: [
    {
      side: 'client',
      point: 'file-view.views',
      key: '.excalidraw',
      id: 'excalidraw',
      title: 'Excalidraw 画布',
      code: true,
    },
  ],
  needs: [],
  hosts: [],
}

function world(plugins: readonly StockedPluginView[]) {
  let read: StockRead = { kind: 'read', plugins }
  let answers: StockInstalled[] = []
  const asked: StockInstallAsked[] = []
  const installed = vi.fn()
  const stock: StockFace = {
    read: async () => read,
    async install(given) {
      asked.push(given)
      return answers.shift() ?? { kind: 'done', told: null }
    },
  }
  const rowOf = (name: string) => document.querySelector<HTMLElement>(`[data-plugin-row="${name}"]`)
  const draw = (held: string) => (
    <>
      {held.split(' ').map(name => (
        <button key={name} type="button" data-plugin-row={name} />
      ))}
      <StockSection stock={stock} held={held} installed={installed} rowOf={rowOf} />
    </>
  )
  const view = render(draw(''))
  return {
    asked,
    installed,
    reads: (next: StockRead) => void (read = next),
    answer: (...next: StockInstalled[]) => void (answers = next),
    held: (held: string) => view.rerender(draw(held)),
    view,
  }
}
const button = (name: string) => screen.findByRole('button', { name })
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 0)))

it('shows what can be installed; pressing tells what it puts where and what of it runs, and only then installs it', async () => {
  const w = world([VIEW])
  await screen.findByRole('heading', { name: '可以装上的' })
  expect(screen.getByText('看 Excalidraw 的图')).not.toBeNull()
  fireEvent.click(await button('装上「Excalidraw 画布」'))
  expect(w.asked).toEqual([])
  const panel = await screen.findByRole('dialog')
  expect(panel.textContent).toContain('装上「Excalidraw 画布」')
  expect(panel.textContent).toContain(
    '「Excalidraw 画布」，用在 .excalidraw：会运行的代码，在客户端跑',
  )
  w.reads({ kind: 'read', plugins: [{ ...VIEW, standing: 'held' }] })
  fireEvent.click(await button('装上'))
  await waitFor(() =>
    expect(w.asked).toEqual([
      {
        operation: expect.any(String) as string,
        name: 'excalidraw-view',
        version: 'sha256:carried',
        replace: false,
      },
    ]),
  )
  await waitFor(() => expect(w.installed).toHaveBeenCalledOnce())
  await screen.findByText('装上了。')
  w.held('excalidraw-view')
  await waitFor(() => expect(screen.queryByRole('heading', { name: '可以装上的' })).toBeNull())
})

it('is not there when there is nothing left to install', async () => {
  const w = world([
    { ...VIEW, standing: 'held' },
    { ...VIEW, name: 'b', standing: 'disabled' },
  ])
  await settle()
  expect(w.view.container.textContent).toBe('')
})

it('says it cannot be read, and reads again when asked', async () => {
  const w = world([VIEW])
  w.reads({ kind: 'unavailable' })
  w.held('changed')
  await screen.findByText('现在读不出有哪些可以装上')
  w.reads({ kind: 'read', plugins: [VIEW] })
  fireEvent.click(await button('重试'))
  await button('装上「Excalidraw 画布」')
})

it('a newer one than the one held is offered as that, and replaces it only once that was read', async () => {
  const w = world([{ ...VIEW, standing: 'other' }])
  await screen.findByText('随应用带来的有新的一版，你手上的那一份没有动。')
  fireEvent.click(await button('换成新的「Excalidraw 画布」'))
  const panel = await screen.findByRole('dialog')
  expect(panel.textContent).toContain('你手上的那一版留在它的版本里，不会丢。')
  fireEvent.click(await button('换成新的'))
  await waitFor(() => expect(w.asked.map(({ replace }) => replace)).toEqual([true]))
})

it('an answer that did not come is not told as failed: asking again sends the same operation', async () => {
  const w = world([VIEW])
  w.answer({ kind: 'unknown' }, { kind: 'refused', text: '现在装不了，过一会儿再试。' })
  fireEvent.click(await button('装上「Excalidraw 画布」'))
  fireEvent.click(await button('装上'))
  await screen.findByText('没有等到答复，不知道装上没有')
  expect(((await button('装上「Excalidraw 画布」')) as HTMLButtonElement).disabled).toBe(true)
  const line = () => document.activeElement?.className
  await waitFor(() => expect(line()).toBe('plugin-stock-sent'))
  const again = await button('再问一次')
  again.focus()
  fireEvent.click(again)
  await waitFor(() => expect(w.asked).toHaveLength(2))
  expect(line()).toBe('plugin-stock-sent')
  await screen.findByRole('alert')
  expect(line()).toBe('plugin-stock-sent')
  expect(w.asked[1]).toEqual(w.asked[0])
})

it('what is not simply installed and enabled is told, and stays there', async () => {
  const w = world([VIEW])
  const text = '装上了这一版。它仍停用着，启用之后才生效。'
  w.answer({ kind: 'done', told: text })
  fireEvent.click(await button('装上「Excalidraw 画布」'))
  fireEvent.click(await button('装上'))
  await screen.findByText(text)
  w.reads({ kind: 'read', plugins: [{ ...VIEW, standing: 'disabled' }] })
  w.held('excalidraw-view')
  await waitFor(() => expect(screen.queryByRole('list', { name: '可以装上的' })).toBeNull())
  expect(screen.getByText(text)).not.toBeNull()
})

it.each<readonly [StockInstalled, string]>([
  [
    { kind: 'done', told: '装上了这一版。它仍停用着，启用之后才生效。' },
    '装上了这一版。它仍停用着，启用之后才生效。',
  ],
  [{ kind: 'unknown' }, '没有等到答复，不知道装上没有'],
])(
  'what became of %o stays, and so does whoever is on it, while the list cannot be read again',
  async (answer, said) => {
    const w = world([VIEW])
    w.answer(answer, { kind: 'refused', text: '现在装不了，过一会儿再试。' })
    fireEvent.click(await button('装上「Excalidraw 画布」'))
    fireEvent.click(await button('装上'))
    await screen.findByText(said)
    const line = document.querySelector<HTMLElement>('.plugin-stock-sent')!
    await waitFor(() => expect(document.activeElement).toBe(line))
    w.reads({ kind: 'unavailable' })
    w.held('changed')
    await screen.findByText('现在读不出有哪些可以装上')
    expect(screen.getByText(said)).not.toBeNull()
    expect(document.activeElement).toBe(line)
    if (answer.kind !== 'unknown') return
    fireEvent.click(await button('再问一次'))
    await screen.findByText('现在装不了，过一会儿再试。')
    expect(w.asked[1]).toEqual(w.asked[0])
  },
)

it('a refusal says why and leaves it there to be pressed again', async () => {
  const w = world([VIEW])
  w.answer({ kind: 'refused', text: '现在装不了，过一会儿再试。' })
  fireEvent.click(await button('装上「Excalidraw 画布」'))
  fireEvent.click(await button('装上'))
  expect((await screen.findByRole('alert')).textContent).toContain('现在装不了，过一会儿再试。')
  expect(((await button('装上「Excalidraw 画布」')) as HTMLButtonElement).disabled).toBe(false)
})

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

it.each([
  [
    { outcome: 'succeeded', body: { version: 'v', changed: true, now: 'enabled' } },
    { kind: 'done', told: null },
  ],
  [
    { outcome: 'succeeded', body: { version: 'v', changed: false, now: 'unread' } },
    { kind: 'done', told: '装上了。现在读不出它启用着没有。' },
  ],
  [{ outcome: 'unknown' }, { kind: 'unknown' }],
  [{ outcome: 'uncertain' }, { kind: 'unknown' }],
  [
    { outcome: 'conflict', body: { reason: 'held-other', held: 'a', stocked: 'b' } },
    { kind: 'refused', text: '你手上的那一份和它不是同一版，没有动它。' },
  ],
  [{ outcome: 'basis-unavailable' }, { kind: 'refused', text: '现在装不了，过一会儿再试。' }],
  [
    { outcome: 'not-found', body: {} },
    { kind: 'refused', text: '它已经不在可以装上的里面了。' },
  ],
])('the answer %o is told as %o', async (answer, due) => {
  const install = vi.fn(async () => answer)
  const face = stockOf({ 'install-stock': install } as never, TENANT)
  const asked = { operation: 'o', name: 'n', version: 'v', replace: false }
  expect(await face?.install(asked)).toEqual(due)
  install.mockRejectedValueOnce(new Error('the line broke'))
  expect(await face?.install(asked)).toEqual({ kind: 'unknown' })
})

it('a list that cannot be had is unavailable and no empty list', async () => {
  const list = vi.fn(async () => ({ outcome: 'basis-unavailable' }))
  const face = stockOf({ 'list-stock': list } as never, TENANT)
  expect(await face?.read()).toEqual({ kind: 'unavailable' })
  list.mockRejectedValueOnce(new Error('the line broke'))
  expect(await face?.read()).toEqual({ kind: 'unavailable' })
  expect(stockOf({} as never, 'nobody')).toBeUndefined()
})
