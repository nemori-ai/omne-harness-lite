// @vitest-environment happy-dom
import type { FileSource } from '@omne-harness/file-view-contract'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_DRAFTS, type DraftMarks } from '../src/model/file-drafts.ts'
import { treeMemory } from '../src/model/tree-memory.ts'
import type { Attached, AttachedReader } from '../src/ports.ts'
import type { PointedThing, Pointing } from '../src/ports.ts'
import { FilesTab } from '../src/view/files-tab.tsx'
import { PointingContext } from '../src/view/point-at.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { fakeFiles, place, TENANT, tenant } from './fixtures/fake-files.ts'
import { SHOWN_HEIGHT, stubSight } from './fixtures/in-sight.ts'
import { openerOf } from './fixtures/opener.ts'

let sight: ReturnType<typeof stubSight>
beforeEach(() => {
  stubAnimation()
  sight = stubSight()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const idle = (ms = 0) =>
  act(async () => {
    for (let round = 0; round < 4; round += 1) await new Promise(done => setTimeout(done, ms / 4))
  })
const attachedTo = (...places: readonly object[]): Attached =>
  ({ kind: 'attached', through: null, places }) as unknown as Attached

function setup(
  files: Parameters<typeof fakeFiles>[0],
  now: Attached = attachedTo(place()),
  memory = treeMemory(),
  drafts: DraftMarks = NO_DRAFTS,
  pointing: Pointing | null = null,
) {
  const fake = fakeFiles(files)
  const shown: FileSource[] = []
  const onShow: (() => void)[] = []
  const { pass, ...world } = openerOf(fake, {
    drafts,
    drawBeside: (_ask, tell) => (onShow.push(tell), null),
    place: () => ({
      here:
        () =>
        ({ source }) => (shown.push(source), 'opened'),
    }),
  })
  const listeners = new Set<() => void>()
  let current = now
  const choose = vi.fn((): true | string => true)
  const attached: AttachedReader = {
    read: () => current,
    subscribe: (_tenant, _session, listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    choose,
  }
  const view = render(
    <PointingContext.Provider value={pointing}>
      <FilesTab
        kit={{ ...world, drafts, memory, changed: null }}
        attached={attached}
        scope={TENANT}
        tenant={tenant}
        session="ses_a"
      />
    </PointingContext.Provider>,
  )
  const become = (next: Attached) =>
    act(() => {
      current = next
      for (const listener of listeners) listener()
    })
  return { fake, shown, onShow, choose, become, memory, view, pass, inTree: world.shown }
}

const rows = () =>
  [...document.querySelectorAll('[role=treeitem]')].map(
    row => row.querySelector('.workspace-file-name')?.textContent,
  )
const row = (name: string) => screen.getByRole('treeitem', { name })
const scroller = () => document.querySelector<HTMLElement>('.workspace-files-rows')!
const field = () => screen.getByRole('combobox', { name: '按名字或内容找' })
const type = async (text: string) => {
  fireEvent.change(field(), { target: { value: text } })
  await idle(240)
}
const found = () => [...document.querySelectorAll('.workspace-file')].map(each => each.textContent)

it('one workspace: its name stands above the search and the tree, and a press opens a file', async () => {
  const { shown } = setup({ 'src/cart.ts': 'a', 'README.md': 'b' })
  await idle()
  expect(document.querySelector('.workspace-files-of')?.textContent).toBe('shop工作区')
  expect(rows()).toEqual(['src', 'README.md'])
  expect(row('src').getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(row('src'))
  await idle()
  expect(rows()).toEqual(['src', 'cart.ts', 'README.md'])
  expect(row('cart.ts').getAttribute('aria-level')).toBe('2')
  fireEvent.click(row('cart.ts'))
  await idle()
  expect(shown.map(source => source.facts().origin)).toEqual(['src/cart.ts'])
  expect(row('cart.ts').getAttribute('aria-selected')).toBe('true')
  fireEvent.click(row('src'))
  expect(rows()).toEqual(['src', 'README.md'])
})

it('ten thousand files: only the rows in sight are drawn, wherever a person scrolls, and the end is reached', async () => {
  const names = Array.from({ length: 10_000 }, (_, at) => `f${String(at).padStart(5, '0')}.txt`)
  const { fake } = setup(Object.fromEntries(names.map(name => [name, ''])))
  await idle()
  const most = SHOWN_HEIGHT / 32 + 2 * 8 + 2
  expect(rows()).toContain('f00000.txt')
  expect(rows().length).toBeLessThanOrEqual(most)
  let end = 0
  for (let round = 0; round < 40 && !rows().includes('f09999.txt'); round += 1) {
    end = scroller().scrollHeight - SHOWN_HEIGHT
    scroller().scrollTop = end
    fireEvent.scroll(scroller())
    await idle()
    expect(rows().length).toBeLessThanOrEqual(most + 1)
  }
  expect(rows().at(-1)).toBe('f09999.txt')
  expect(end).toBe(10_000 * 32 - SHOWN_HEIGHT)
  scroller().scrollTop = 5000 * 32
  const began = performance.now()
  fireEvent.scroll(scroller())
  await act(async () => undefined)
  expect(performance.now() - began).toBeLessThan(200)
  expect(rows()).toContain('f05000.txt')
  // Every page of the first reading once, and once more what stood there when the watch began.
  expect(fake.paths('list-files').length).toBeLessThanOrEqual(22)
})

it('files that come and go above what a person looks at do not move it; at the very top the new ones show', async () => {
  const names = Array.from({ length: 200 }, (_, at) => `m${String(at).padStart(3, '0')}`)
  const { fake } = setup(Object.fromEntries(names.map(name => [name, ''])))
  await idle()
  fake.write('a-new', '')
  act(() => fake.tell())
  await idle()
  expect(scroller().scrollTop).toBe(0)
  expect(rows()[0]).toBe('a-new')
  scroller().scrollTop = 50 * 32 + 5
  fireEvent.scroll(scroller())
  for (const name of ['b1', 'b2', 'b3']) fake.write(name, '')
  act(() => fake.tell())
  await idle()
  expect(scroller().scrollTop).toBe(53 * 32 + 5)
  for (const name of ['a-new', 'b1', 'b2', 'b3']) fake.remove(name)
  act(() => fake.tell())
  await idle()
  expect(scroller().scrollTop).toBe(49 * 32 + 5)
})

it('the tree of another session on the same instance stands where it was left', async () => {
  const files = {
    ...Object.fromEntries(Array.from({ length: 90 }, (_, at) => [`src/s${String(at + 10)}`, ''])),
    ...Object.fromEntries(Array.from({ length: 90 }, (_, at) => [`z${String(at + 10)}`, ''])),
  }
  const first = setup(files)
  await idle()
  fireEvent.click(row('src'))
  await idle()
  scroller().scrollTop = 60 * 32
  fireEvent.scroll(scroller())
  await idle()
  const top = rows()
  first.view.unmount()
  setup(files, attachedTo(place()), first.memory)
  await idle()
  expect(scroller().scrollTop).toBe(60 * 32)
  fireEvent.scroll(scroller())
  await idle()
  expect(rows()).toEqual(top)
})

it('the keyboard walks the tree: arrows move, open and shut, Enter opens a file or a directory', async () => {
  const { shown } = setup({ 'src/cart.ts': 'a', 'a.md': 'b' })
  await idle()
  expect(document.querySelectorAll('[role=treeitem][tabindex="0"]')).toHaveLength(1)
  const press = async (key: string) => {
    fireEvent.keyDown(document.activeElement!, { key, code: key })
    fireEvent.keyUp(document.activeElement!, { key, code: key })
    await idle(40)
  }
  row('src').focus()
  await press('ArrowRight')
  expect(rows()).toEqual(['src', 'cart.ts', 'a.md'])
  await press('ArrowDown')
  expect(document.activeElement).toBe(row('cart.ts'))
  await press('Enter')
  expect(shown).toHaveLength(1)
  await press('ArrowUp')
  await press('Enter')
  expect(rows()).toEqual(['src', 'a.md'])
  await press('End')
  expect(document.activeElement).toBe(row('a.md'))
})

it('looking for something takes the place of the tree: names, then content with its lines; Escape gives the tree back', async () => {
  const { shown } = setup({ 'src/cart.ts': 'one\nconst Total = cart', 'docs/cart.md': 'x' })
  await idle()
  fireEvent.click(row('src'))
  await idle()
  await type('cart')
  expect(document.querySelector('[role=tree]')).toBeNull()
  expect(found()).toEqual([
    '名字',
    'cart.mddocs',
    'cart.tssrc',
    '内容',
    'cart.tssrc',
    '2const Total = cart',
  ])
  expect(screen.getByText('没有找的：被忽略 2 处。')).toBeTruthy()
  field().focus()
  fireEvent.keyDown(field(), { key: 'ArrowDown' })
  fireEvent.keyDown(field(), { key: 'ArrowDown' })
  const chosen = screen.getByRole('option', { selected: true })
  expect(chosen.textContent).toBe('cart.tssrc')
  expect(field().getAttribute('aria-activedescendant')).toBe(chosen.id)
  expect(document.activeElement).toBe(field())
  fireEvent.keyDown(field(), { key: 'Enter' })
  await idle()
  expect(shown.map(source => source.facts().origin)).toEqual(['src/cart.ts'])
  fireEvent.click(screen.getByRole('option', { name: /const Total/ }))
  await idle()
  expect(shown).toHaveLength(2)
  fireEvent.keyDown(field(), { key: 'Escape' })
  await idle()
  expect(rows()).toEqual(['docs', 'src', 'cart.ts'])
})

it('a directory that is found is shown in the tree, opened on the way down; looking again later leaves the tree where it is', async () => {
  const files = Object.fromEntries(
    Array.from({ length: 80 }, (_, at) => [`src/lib/part${String(at + 10)}.ts`, '']),
  )
  setup({ ...files, 'src/lib/pricing/tax.ts': '', 'zoo/a.ts': '' })
  await idle()
  await type('pricing')
  fireEvent.click(screen.getByRole('option', { name: /pricing/ }))
  await idle()
  expect(field()).toHaveProperty('value', '')
  expect(rows().slice(0, 4)).toEqual(['src', 'lib', 'pricing', 'tax.ts'])
  expect(row('pricing').getAttribute('tabindex')).toBe('0')
  scroller().scrollTop = 40 * 32
  fireEvent.scroll(scroller())
  await type('zoo')
  fireEvent.keyDown(field(), { key: 'Escape' })
  await idle()
  expect(scroller().scrollTop).toBe(40 * 32)
})

it('nothing found says so; what is ignored can be looked through as well', async () => {
  const { fake } = setup({ 'a.md': 'x' })
  await idle()
  await type('nowhere')
  expect(screen.getByText('没有名字或内容里有「nowhere」的文件。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '也找被忽略的' }))
  await idle()
  expect(fake.asked.at(-1)?.body['everything']).toBe(true)
  expect(screen.queryByRole('button', { name: '也找被忽略的' })).toBeNull()
})

it('what could not be looked for is not told as nothing: it says which could not, by name or by content', async () => {
  const { fake } = setup({ 'a.md': 'x' })
  await idle()
  fake.refuse('find-files', body => (body['pattern'] as { by: string }).by === 'name')
  await type('nowhere')
  expect(screen.getByText('shop 里按名字没有找成：工作区暂时读不到。')).toBeTruthy()
  expect(screen.queryByText(/^没有名字或内容里有/)).toBeNull()
  fake.refuse('find-files', () => true)
  await type('elsewhere')
  expect(screen.getByText('shop 没有找成：工作区暂时读不到。')).toBeTruthy()
  expect(screen.queryByText(/^没有名字或内容里有/)).toBeNull()
})

it('a file that cannot be opened says why above the tree, until another is opened', async () => {
  const { fake } = setup({ 'a.md': 'x', 'b.md': 'y' })
  await idle()
  fake.remove('a.md')
  fireEvent.click(row('a.md'))
  await idle()
  expect(screen.getByText('打不开 a.md：它已经不在了。')).toBeTruthy()
  fireEvent.click(row('b.md'))
  await idle()
  expect(screen.queryByText(/打不开/)).toBeNull()
})

it('while the connection is lost the tree stays and says it may be old', async () => {
  const { fake } = setup({ 'a.md': 'x' })
  await idle()
  act(() => fake.offline(true))
  await idle()
  expect(screen.getByRole('status').textContent).toBe(
    '连接断了，看到的可能是旧的。连上后会自己更新。',
  )
  expect(rows()[0]).toBe('a.md')
})

it('files that change while the connection is lost are seen once it is back by itself, in the tree and in the open file', async () => {
  const { fake, shown, pass } = setup({ 'src/cart.ts': 'old', 'a.md': 'x' })
  await idle()
  fireEvent.click(row('src'))
  await idle()
  fireEvent.click(row('cart.ts'))
  await idle()
  const [source] = shown
  const news: unknown[] = []
  const stop = source!.watch(each => news.push(each))
  await idle()
  act(() => fake.offline(true))
  await idle()
  fake.write('src/cart.ts', 'new words')
  fake.write('src/tax.ts', '')
  fake.remove('a.md')
  expect(await source!.read()).toEqual({ kind: 'read', bytes: new TextEncoder().encode('old') })
  news.length = 0
  fake.offline(false)
  await vi.waitFor(() => expect(rows()).toEqual(['src', 'cart.ts', 'tax.ts']), 5_000)
  expect(screen.queryByRole('status')).toBeNull()
  pass()
  await idle()
  expect(news).toContainEqual({ kind: 'changed' })
  expect(source!.facts()).not.toHaveProperty('doubt')
  const read = await source!.read()
  expect(read.kind === 'read' && new TextDecoder().decode(read.bytes)).toBe('new words')
  stop()
})

it('what was looked for while the connection was lost is found once it is back by itself', async () => {
  const { fake } = setup({ 'src/cart.ts': 'open cart' })
  await idle()
  act(() => fake.offline(true))
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'cart' } })
  await vi.waitFor(() => expect(screen.getByText(/没有找成：连不上服务/)).toBeTruthy(), 5_000)
  fake.offline(false)
  await vi.waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3), 5_000)
  expect(screen.queryByText(/没有找成/)).toBeNull()
})

it('when a person may no longer see the workspace, it says so and does not promise to go on by itself', async () => {
  const { fake } = setup({ 'a.md': 'x' })
  await idle()
  act(() => fake.end({ kind: 'ended', reason: 'denied' }))
  await idle()
  expect(screen.getByRole('status').textContent).toBe('没有权限看工作区，看到的可能是旧的。')
})

it('a tab that is put away hears of no files; brought back, it reads again', async () => {
  const { fake } = setup({ 'a.md': 'x' })
  await idle()
  act(() => sight.see(false))
  await idle()
  expect(fake.observers()).toBe(0)
  fake.write('b.md', 'y')
  act(() => sight.see(true))
  await idle()
  expect(rows()).toEqual(['a.md', 'b.md'])
})

it('several workspaces: a row each, the main one first and named so, a read-only one marked, one of no use with its reason', async () => {
  const { shown } = setup(
    { 'a.md': 'x' },
    attachedTo(
      place(),
      place({ instance: 'wsi_2', name: 'api', writable: false }),
      place({
        instance: 'wsi_3',
        name: 'old',
        standing: { kind: 'unusable', reason: '目录不在了', path: '/srv/old' },
      }),
    ),
  )
  await idle()
  expect(screen.getByText('目录不在了').title).toBe('目录不在了。/srv/old')
  expect(document.querySelector('.workspace-files-of')).toBeNull()
  expect(found()).toEqual(['shop主', 'a.md', 'api只读', 'a.md', 'old目录不在了'])
  expect(row('old').hasAttribute('aria-expanded')).toBe(false)
  fireEvent.click(screen.getAllByRole('treeitem', { name: 'a.md' })[1]!)
  await idle()
  expect(shown.map(source => source.facts().origin)).toEqual(['api · a.md'])
})

it('nothing attached: it says so and opens the choice; where the choice cannot be opened it says why', async () => {
  const { choose, become } = setup({ 'a.md': 'x' }, { kind: 'none' })
  expect(screen.getByText('这个会话没有挂工作区。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '选工作区' }))
  expect(choose).toHaveBeenCalledWith(TENANT, 'ses_a')
  expect(screen.queryByText(/现在选不了/)).toBeNull()
  choose.mockReturnValue('会话已归档')
  fireEvent.click(screen.getByRole('button', { name: '选工作区' }))
  expect(screen.getByText('现在选不了：会话已归档。')).toBeTruthy()
  become(attachedTo(place()))
  await idle()
  expect(rows()).toEqual(['a.md'])
  become({ kind: 'emptied' })
  expect(screen.getByText('这个会话没有挂工作区。')).toBeTruthy()
})

it('what is not known yet, cannot be read, or cannot be used is not drawn as an empty directory', async () => {
  const { become } = setup({ 'a.md': 'x' }, { kind: 'unread' })
  expect(screen.getByText('正在读这个会话的工作区…')).toBeTruthy()
  become({ kind: 'unreadable', reason: 'basis-unavailable' })
  expect(screen.getByRole('alert').textContent).toContain('现在读不到这个会话挂着哪个工作区。')
  become(attachedTo(place({ standing: { kind: 'unusable', reason: '目录不在了' } })))
  expect(screen.getByRole('alert').textContent).toBe('现在看不了它的文件：目录不在了。')
  const standing = { kind: 'unusable', reason: '目录不在了', path: '/srv/shop' } as const
  become(attachedTo(place({ standing })))
  expect(screen.getByRole('alert').textContent).toBe(
    '现在看不了它的文件：目录不在了。它在 /srv/shop。',
  )
  expect(document.querySelector('.workspace-files-of')?.textContent).toBe('shop工作区')
  expect(screen.queryByRole('tree')).toBeNull()
})

it('a DRB: its workspaces, that it has none, and why it cannot be used', async () => {
  const drb = (places: readonly object[], unusable: string | null = null): Attached =>
    ({ kind: 'attached', through: { title: '结算改版', unusable }, places }) as unknown as Attached
  const { become } = setup({ 'a.md': 'x' }, drb([place()]))
  await idle()
  const line = () => document.querySelector('.workspace-files-of')?.textContent
  expect(line()).toBe('shop在 结算改版 里')
  become(drb([place(), place({ instance: 'wsi_2', name: 'api' })]))
  await idle()
  expect(line()).toBe('结算改版DRB')
  expect(within(screen.getByRole('tree')).getAllByRole('treeitem')).toHaveLength(4)
  become(drb([]))
  expect(screen.getByText('结算改版里没有工作区。')).toBeTruthy()
  become(drb([], '这份 DRB 不在用'))
  expect(screen.getByRole('alert').textContent).toBe('结算改版用不了：这份 DRB 不在用。')
})

describe('files with a draft', () => {
  const identity = (path: string) => JSON.stringify(['workspace', 'wsp_1', 'wsi_1', path])
  function marks(...paths: readonly string[]) {
    const listeners = new Set<() => void>()
    let now: ReadonlyMap<string, unknown> = new Map(paths.map(path => [identity(path), 'drafted']))
    const relocate = vi.fn(async (from: string, to: string) => {
      const next = new Map(now)
      if (next.delete(from)) next.set(to, 'drafted')
      now = next
      for (const listener of listeners) listener()
    })
    const watch = (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
    return { read: () => now, watch, relocate }
  }
  const drafted = () =>
    [...document.querySelectorAll('[role=treeitem]')]
      .filter(each => within(each as HTMLElement).queryByRole('img', { name: '有没存的改动' }))
      .map(each => each.querySelector('.workspace-file-name')?.textContent)

  it('have a dot, and one that is gone keeps a row that says so and opens', async () => {
    const drafts = marks('src/cart.ts', 'src/old.ts', 'lib/deep/gone.ts', 'elsewhere/../x')
    const { shown } = setup({ 'src/cart.ts': 'a', 'src/tax.ts': 'b' }, undefined, undefined, drafts)
    await idle()
    fireEvent.click(row('src'))
    await idle()
    expect(drafted()).toEqual(['cart.ts', 'old.ts', 'lib/deep/gone.ts', 'elsewhere/../x'])
    expect(row('old.ts').textContent).toContain('文件没了，草稿还在')
    fireEvent.click(row('old.ts'))
    await idle()
    expect(shown[0]!.facts()).toMatchObject({ name: 'old.ts', origin: 'src/old.ts' })
    expect(await shown[0]!.read()).toEqual({ kind: 'gone' })
    expect(row('old.ts').getAttribute('aria-selected')).toBe('true')
  })

  it('go on having it where they went, and the row chosen and the directory open go along', async () => {
    const drafts = marks('src/cart.ts')
    const { fake } = setup({ 'src/cart.ts': 'a' }, undefined, undefined, drafts)
    await idle()
    fireEvent.click(row('src'))
    await idle()
    fireEvent.click(row('cart.ts'))
    await idle()
    fake.remove('src/cart.ts')
    fake.write('lib/cart.ts', 'a')
    const moved = [{ from: 'src', to: 'lib' }]
    act(() =>
      fake.tell({
        files: ['src', 'lib'],
        moved,
        by: { kind: 'named', name: 'agent', who: 'agent' },
      }),
    )
    await idle()
    expect(rows()).toEqual(['lib', 'cart.ts'])
    expect(drafted()).toEqual(['cart.ts'])
    expect(row('cart.ts').getAttribute('aria-selected')).toBe('true')
    expect(drafts.relocate).toHaveBeenCalledTimes(1)
  })
})

describe('files an agent changed', () => {
  const fresh = () =>
    [...document.querySelectorAll('[role=treeitem]')]
      .filter(each => each.querySelector('.workspace-file-fresh')?.textContent === '刚改')
      .map(each => each.querySelector('.workspace-file-name')?.textContent)
  /** Its mark comes with a little motion, once: folding and scrolling do not bring that again. */
  const isNew = (name: string) =>
    row(name).querySelector('.workspace-file-fresh')?.getAttribute('data-new') === 'true'

  it('say so in the tree, on the directory while it is shut, until the person comes to see the file', async () => {
    const { fake, onShow } = setup({ 'src/cart.ts': 'a', 'src/tax.ts': 'b', 'a.md': '' })
    fake.record('agent', { kind: 'written', path: 'src/cart.ts' })
    fake.record('person', { kind: 'written', path: 'a.md' })
    await idle()
    expect(fresh()).toEqual(['src'])
    expect(isNew('src')).toBe(true)
    expect(row('src').title).toBe('src：里面有刚改过的')
    fireEvent.click(row('src'))
    await idle()
    expect(fresh()).toEqual(['cart.ts'])
    expect(isNew('cart.ts')).toBe(false)
    expect(row('cart.ts').title).toBe('src/cart.ts：刚改过')
    fireEvent.click(row('cart.ts'))
    await idle()
    expect(fresh()).toEqual(['cart.ts'])
    act(() => onShow[0]!())
    expect(fresh()).toEqual([])
    await idle()
    act(() => fake.record('agent', { kind: 'written', path: 'src/cart.ts' }))
    await idle()
    expect(fresh()).toEqual(['cart.ts'])
    expect(isNew('cart.ts')).toBe(true)
    act(() => onShow[0]!())
    await idle()
    expect(fresh()).toEqual([])
  })

  const GAP = '有一段改动没有记录，可能还有别的文件变过'
  const gaps = () =>
    [...document.querySelectorAll('[data-inline-notice]')].filter(each =>
      each.textContent?.includes(GAP),
    )

  it('of which one has no record: that is said above the tree until the person puts it away', async () => {
    const { fake } = setup({ 'src/cart.ts': 'a', 'a.md': '' })
    fake.record('agent', { kind: 'written', path: 'src/cart.ts' })
    await idle()
    expect(gaps()).toEqual([])
    act(() => fake.miss())
    await idle()
    expect([gaps().length, fresh()]).toEqual([1, ['src']])
    expect(gaps()[0]!.getAttribute('role')).toBe('status')
    fireEvent.click(within(gaps()[0] as HTMLElement).getByRole('button', { name: '收掉' }))
    expect(gaps()).toEqual([])
    act(() => fake.record('agent', { kind: 'written', path: 'a.md' }))
    await idle()
    expect([gaps(), fresh()]).toEqual([[], ['src', 'a.md']])
    act(() => fake.miss())
    await idle()
    expect(gaps()).toHaveLength(1)
  })

  it('in one of several workspaces: that is said once for all, and put away for all', async () => {
    const both = attachedTo(place(), { ...place(), instance: 'wsi_2', name: 'docs' })
    const { fake } = setup({ 'a.md': '' }, both)
    fake.miss()
    await idle()
    expect(gaps()).toHaveLength(1)
    fireEvent.click(within(gaps()[0] as HTMLElement).getByRole('button', { name: '收掉' }))
    expect(gaps()).toEqual([])
  })

  it('while the connection was lost say so once it is back, without the person doing anything', async () => {
    const { fake } = setup({ 'src/cart.ts': 'a', 'b.md': '' })
    await idle()
    act(() => fake.offline(true))
    fake.record('agent', { kind: 'written', path: 'src/cart.ts' })
    await idle()
    expect(fresh()).toEqual([])
    fake.offline(false)
    await vi.waitFor(() => expect(fresh()).toEqual(['src']), 5_000)
  })
})

it('a file or a directory is pointed at from its row, by the button, by the key while the focus is on it, and by a drag', async () => {
  const pointed: (readonly PointedThing[])[] = []
  let atHand: (() => readonly PointedThing[]) | null = null
  let answer: true | string = true
  const pointing: Pointing = {
    drag: 'test/pointed',
    point: things => (pointed.push(things), answer),
    offer: give => {
      atHand = give
      return () => (atHand = null)
    },
  }
  setup(
    { 'src/cart.ts': 'a', 'README.md': 'b' },
    attachedTo(place()),
    treeMemory(),
    NO_DRAFTS,
    pointing,
  )
  await idle()
  const buttonOf = (name: string) =>
    within(row(name)).getByRole('button', { name: `把「${name}」指给 agent` })
  fireEvent.click(buttonOf('README.md'))
  fireEvent.click(buttonOf('src'))
  expect(
    pointed.flat().map(({ shown, kind, within: at, version }) => [shown, kind, at, version]),
  ).toEqual([
    ['@README.md', '文件', 'shop', null],
    ['@src', '目录', 'shop', null],
  ])
  expect(rows()).toEqual(['src', 'README.md'])
  expect(atHand).toBeNull()
  act(() => row('README.md').focus())
  expect((atHand as (() => readonly PointedThing[]) | null)?.()[0]?.shown).toBe('@README.md')
  act(() => row('README.md').blur())
  expect(atHand).toBeNull()
  const carried = new Map<string, string>()
  fireEvent.dragStart(row('src'), {
    dataTransfer: { setData: (type: string, data: string) => carried.set(type, data) },
  })
  expect(JSON.parse(carried.get('test/pointed') ?? '')).toEqual(pointed[1])
  expect(carried.get('text/plain')).toBe('@src')
  answer = '没有打开的会话，或这个会话现在不收话'
  fireEvent.click(buttonOf('src'))
  expect(within(row('src')).getByRole('status').textContent).toBe(answer)
  act(() => row('README.md').focus())
  cleanup()
  expect(atHand).toBeNull()
})

it('with nobody to point, no row has a button for it, and none is dragged', async () => {
  setup({ 'README.md': 'b' })
  await idle()
  expect(within(row('README.md')).queryByRole('button', { name: /指给 agent/u })).toBeNull()
  expect(row('README.md').getAttribute('draggable')).toBe('false')
})

describe('the menu of a row, by the right button', () => {
  const menuOf = async (name: string) => {
    fireEvent.contextMenu(row(name))
    await idle()
    return screen.queryAllByRole('menuitem').map(item => item.textContent)
  }
  const pick = async (name: string) => {
    fireEvent.click(screen.getByRole('menuitem', { name }))
    await idle()
  }
  const pointingAt = (pointed: string[]): Pointing => ({
    drag: 'test/pointed',
    point: things => (pointed.push(...things.map(({ shown }) => shown)), true),
    offer: () => () => undefined,
  })

  it('points at it first, and has all that can be done to it', async () => {
    const pointed: string[] = []
    const files = { 'src/cart.ts': 'a', 'README.md': 'b' }
    setup(files, attachedTo(place()), treeMemory(), NO_DRAFTS, pointingAt(pointed))
    await idle()
    expect(await menuOf('src')).toEqual(['指给 agent', '新建目录', '改名', '移动到…', '删除'])
    await pick('指给 agent')
    expect(await menuOf('README.md')).toEqual(['指给 agent', '改名', '移动到…', '删除'])
    await pick('指给 agent')
    expect(pointed).toEqual(['@src', '@README.md'])
    expect(screen.queryAllByRole('menuitem')).toEqual([])
    await menuOf('README.md')
    await pick('删除')
    expect(within(row('README.md')).getByRole('button', { name: '删除' })).toBeTruthy()
    await menuOf('src')
    await pick('改名')
    expect(screen.getByRole('textbox', { name: '「src」的新名字' })).toBeTruthy()
  })

  it('of what can only be read points at it and no more; a link, and a tree nobody points from, have none', async () => {
    const pointed: string[] = []
    const reading = attachedTo(place({ writable: false }))
    setup(
      { 'a.ts': 'a', to: { kind: 'link' } },
      reading,
      treeMemory(),
      NO_DRAFTS,
      pointingAt(pointed),
    )
    await idle()
    expect(await menuOf('a.ts')).toEqual(['指给 agent'])
    await pick('指给 agent')
    expect(pointed).toEqual(['@a.ts'])
    expect(await menuOf('to')).toEqual([])
    cleanup()
    setup({ 'a.ts': 'a' }, reading)
    await idle()
    expect(await menuOf('a.ts')).toEqual([])
  })
})

describe('what is asked for from elsewhere', () => {
  const at = { tenant, workspace: 'wsp_1', instance: 'wsi_1' }

  it('is shown in the tree with the way down to it open, and takes the focus wherever that was', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 80 }, (_, each) => [`src/lib/part${String(each + 10)}.ts`, '']),
    )
    const outside = document.body.appendChild(document.createElement('button'))
    const { inTree } = setup({ ...files, 'src/zoo/deep/a.ts': '' })
    await idle()
    outside.focus()
    act(() => inTree.ask('ses_a', { at, path: 'src/zoo/deep' }))
    await idle(80)
    expect(document.activeElement).toBe(row('deep'))
    expect(row('deep').getAttribute('aria-expanded')).toBe('true')
    outside.remove()
  })

  it('waits for the tree of its session; a workspace is shown at its root, one that is not there not at all', async () => {
    const { inTree } = setup(
      { 'a.ts': '' },
      attachedTo(place(), place({ instance: 'wsi_2', name: 'site' })),
    )
    await idle()
    act(() => inTree.ask('ses_b', { at, path: '.' }))
    act(() => inTree.ask('ses_a', { at: { ...at, instance: 'wsi_9' }, path: '.' }))
    await idle()
    expect(document.activeElement).toBe(document.body)
    act(() => inTree.ask('ses_a', { at: { ...at, instance: 'wsi_2' }, path: '.' }))
    await idle(80)
    expect(document.activeElement).toBe(row('site'))
    expect(inTree.take('ses_b')).toMatchObject({ path: '.' })
  })

  it('past the first page of a long directory is read on to', async () => {
    const files = Object.fromEntries(
      Array.from({ length: 700 }, (_, each) => [`d${String(each + 1000)}/a.ts`, '']),
    )
    const { inTree } = setup(files)
    await idle()
    act(() => inTree.ask('ses_a', { at, path: 'd1699' }))
    await idle(80)
    expect(document.activeElement).toBe(row('d1699'))
  })
})
