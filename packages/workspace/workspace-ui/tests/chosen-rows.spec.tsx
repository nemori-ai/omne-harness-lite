// @vitest-environment happy-dom
import type { FileSource } from '@omne-harness/file-view-contract'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NO_DRAFTS } from '../src/model/file-drafts.ts'
import { treeMemory } from '../src/model/tree-memory.ts'
import type { Attached, PointedThing, Pointing } from '../src/ports.ts'
import { FilesTab } from '../src/view/files-tab.tsx'
import { PointingContext } from '../src/view/point-at.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { fakeFiles, place, TENANT, tenant } from './fixtures/fake-files.ts'
import { stubSight } from './fixtures/in-sight.ts'
import { openerOf } from './fixtures/opener.ts'

beforeEach(() => {
  stubAnimation()
  stubSight()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const idle = () =>
  act(async () => {
    for (let round = 0; round < 4; round += 1) await new Promise(done => setTimeout(done, 10))
  })
const row = (name: string) => screen.getByRole('treeitem', { name })
const chosen = () =>
  [...document.querySelectorAll('[role=treeitem][aria-selected=true]')].map(
    each => each.querySelector('.workspace-file-name')?.textContent,
  )
const press = async (name: string, held: Readonly<Record<string, boolean>> = {}) => {
  if (fireEvent.mouseDown(row(name), held)) act(() => row(name).focus())
  fireEvent.click(row(name), held)
  await idle()
}
const key = async (code: string, held: readonly string[] = []) => {
  const at = document.activeElement!
  for (const each of held) fireEvent.keyDown(at, { key: each, code: `${each}Left` })
  fireEvent.keyDown(at, { key: code, code })
  fireEvent.keyUp(document, { key: code, code })
  for (const each of held) fireEvent.keyUp(document, { key: each, code: `${each}Left` })
  await idle()
}
const dragOf = (name: string) => {
  const carried = new Map<string, string>()
  fireEvent.dragStart(row(name), {
    dataTransfer: { setData: (type: string, data: string) => carried.set(type, data) },
  })
  const things = JSON.parse(carried.get('test/pointed') ?? '[]') as readonly PointedThing[]
  return { things: things.map(({ shown }) => shown), text: carried.get('text/plain') }
}

async function tree(points = true) {
  const pointed: string[][] = []
  const atHand: { give: (() => readonly PointedThing[]) | null } = { give: null }
  const pointing: Pointing = {
    drag: 'test/pointed',
    point: things => (pointed.push(things.map(({ shown }) => shown)), true),
    offer: give => {
      atHand.give = give
      return () => (atHand.give = null)
    },
  }
  const opened: string[] = []
  const fake = fakeFiles({
    'src/cart.ts': '',
    'a.md': '',
    'b.md': '',
    'c.md': '',
    'd.md': '',
    to: { kind: 'link' },
  })
  const attached = { kind: 'attached', through: null, places: [place()] } as unknown as Attached
  const { pass: _, ...world } = openerOf(fake, {
    drafts: NO_DRAFTS,
    drawBeside: () => null,
    place: () => ({
      here:
        () =>
        ({ source }: Readonly<{ source: FileSource }>) => (
          opened.push(source.facts().name),
          'opened'
        ),
    }),
  } as never)
  render(
    <PointingContext.Provider value={points ? pointing : null}>
      <FilesTab
        kit={{ ...world, drafts: NO_DRAFTS, memory: treeMemory(), changed: null }}
        attached={{ read: () => attached, subscribe: () => () => undefined, choose: () => true }}
        scope={TENANT}
        tenant={tenant}
        session="ses_a"
      />
    </PointingContext.Provider>,
  )
  await idle()
  const given = () => atHand.give?.().map(({ shown }) => shown)
  return { fake, pointed, given, opened }
}

it('several rows are chosen one by one, without being opened, and pointed at together from any of them', async () => {
  const { pointed, given, opened } = await tree()
  await press('c.md', { metaKey: true })
  await press('a.md', { ctrlKey: true })
  await press('src', { metaKey: true })
  expect([chosen(), opened]).toEqual([['src', 'a.md', 'c.md'], []])
  expect(row('src').getAttribute('aria-expanded')).toBe('false')
  expect(screen.getByRole('tree').getAttribute('aria-multiselectable')).toBe('true')
  fireEvent.click(within(row('a.md')).getByRole('button', { name: '把选中的 3 样指给 agent' }))
  expect(pointed).toEqual([['@src', '@a.md', '@c.md']])
  expect(dragOf('c.md')).toEqual({ things: ['@src', '@a.md', '@c.md'], text: '@src @a.md @c.md' })
  expect(given()).toEqual(['@src', '@a.md', '@c.md'])
  await press('a.md', { metaKey: true })
  expect(chosen()).toEqual(['src', 'c.md'])
})

it('a row outside of what is chosen stands for itself alone', async () => {
  const { pointed, given } = await tree()
  await press('a.md', { metaKey: true })
  await press('b.md', { metaKey: true })
  expect(dragOf('d.md').things).toEqual(['@d.md'])
  fireEvent.click(within(row('d.md')).getByRole('button', { name: '把「d.md」指给 agent' }))
  expect(pointed).toEqual([['@d.md']])
  act(() => row('d.md').focus())
  expect(given()).toEqual(['@d.md'])
})

it('begins with the file that is open, as it is the one seen chosen; opening another ends it', async () => {
  const { opened } = await tree()
  await press('b.md')
  expect(chosen()).toEqual(['b.md'])
  await press('d.md', { metaKey: true })
  expect(chosen()).toEqual(['b.md', 'd.md'])
  await press('a.md')
  expect(chosen()).toEqual(['a.md'])
  expect(opened).toEqual(['b.md', 'a.md'])
})

it('takes all from the last one to the one pressed with Shift, but what cannot be pointed at', async () => {
  const { opened } = await tree()
  await press('b.md')
  await press('to', { shiftKey: true })
  expect(chosen()).toEqual(['b.md', 'c.md', 'd.md'])
  await press('src', { shiftKey: true })
  expect(chosen()).toEqual(['src', 'a.md', 'b.md'])
  expect(opened).toEqual(['b.md'])
})

it('a link cannot be chosen, by a press or by a key; the row pressed has the focus', async () => {
  await tree()
  await press('a.md', { metaKey: true })
  await press('to', { metaKey: true })
  expect(chosen()).toEqual(['a.md'])
  act(() => row('to').focus())
  await key('Space')
  expect(chosen()).toEqual(['a.md'])
  act(() => row('a.md').focus())
  fireEvent.click(row('c.md'), { metaKey: true })
  expect(document.activeElement).toBe(row('c.md'))
})

it('begins anew at the row the focus went to since the last choice', async () => {
  await tree()
  await press('a.md', { metaKey: true })
  act(() => row('c.md').focus())
  await key('ArrowDown', ['Shift'])
  expect(chosen()).toEqual(['c.md', 'd.md'])
})

it('is done by keys as well: Shift with the arrows, Space for one, Escape to end it', async () => {
  const { given } = await tree()
  act(() => row('a.md').focus())
  await key('ArrowDown', ['Shift'])
  await key('ArrowDown', ['Shift'])
  expect(chosen()).toEqual(['a.md', 'b.md', 'c.md'])
  await key('ArrowUp', ['Shift'])
  expect(chosen()).toEqual(['a.md', 'b.md'])
  expect(document.activeElement).toBe(row('b.md'))
  await key('ArrowDown')
  await key('ArrowDown')
  await key('Space')
  expect(chosen()).toEqual(['a.md', 'b.md', 'd.md'])
  expect(given()).toEqual(['@a.md', '@b.md', '@d.md'])
  await key('Escape')
  expect(chosen()).toEqual([])
})

it('the menu of one of several has only what is done to them all; that of another row ends the choice', async () => {
  const { pointed } = await tree()
  await press('a.md', { metaKey: true })
  await press('b.md', { metaKey: true })
  fireEvent.contextMenu(row('b.md'))
  await idle()
  const items = () => screen.queryAllByRole('menuitem').map(({ textContent }) => textContent)
  expect(items()).toEqual(['把选中的 2 样指给 agent'])
  fireEvent.click(screen.getByRole('menuitem'))
  await idle()
  expect(pointed).toEqual([['@a.md', '@b.md']])
  fireEvent.contextMenu(row('d.md'))
  await idle()
  expect(items()).toEqual(['指给 agent', '改名', '移动到…', '删除'])
  expect(chosen()).toEqual([])
})

it('counts only what is still in sight: a row that is gone is no longer one of them', async () => {
  await tree()
  await press('src')
  await press('cart.ts', { metaKey: true })
  await press('a.md', { metaKey: true })
  await press('b.md', { metaKey: true })
  act(() => row('src').focus())
  await key('ArrowLeft')
  expect(dragOf('a.md').things).toEqual(['@a.md', '@b.md'])
})

it('where nobody points, a press with a key held is a press', async () => {
  const { opened } = await tree(false)
  await press('a.md', { metaKey: true })
  await press('b.md', { shiftKey: true })
  expect(opened).toEqual(['a.md', 'b.md'])
  expect(screen.getByRole('tree').getAttribute('aria-multiselectable')).toBeNull()
})
