// @vitest-environment happy-dom
import type { FileSource } from '@omne-harness/file-view-contract'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_DRAFTS, type DraftMarks } from '../src/model/file-drafts.ts'
import { treeMemory } from '../src/model/tree-memory.ts'
import type { Attached, AttachedReader } from '../src/ports.ts'
import { FilesTab } from '../src/view/files-tab.tsx'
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

const idle = (ms = 40) =>
  act(async () => {
    for (let round = 0; round < 4; round += 1) await new Promise(done => setTimeout(done, ms / 4))
  })

async function setup(
  files: Parameters<typeof fakeFiles>[0],
  given: Readonly<{ places?: readonly object[]; isOld?: boolean; drafts?: DraftMarks }> = {},
) {
  const { places = [place()], isOld = false, drafts = NO_DRAFTS } = given
  const fake = fakeFiles(files)
  const shown: FileSource[] = []
  const { reads, changes, watch, open, fresh } = openerOf(fake, {
    isOld,
    drafts,
    place: () => ({
      here:
        () =>
        ({ source }) => (shown.push(source), 'opened'),
    }),
  })
  const now = { kind: 'attached', through: null, places } as unknown as Attached
  const attached: AttachedReader = {
    read: () => now,
    subscribe: () => () => undefined,
    choose: () => true,
  }
  render(
    <>
      <FilesTab
        kit={{ reads, changes, watch, open, drafts, fresh, memory: treeMemory() }}
        attached={attached}
        scope={TENANT}
        tenant={tenant}
        session="ses_a"
      />
      <button>外面</button>
    </>,
  )
  await idle()
  const written = () =>
    fake.asked
      .filter(({ operation }) => operation === 'write-file')
      .map(({ body }) => body['write'])
  return { fake, shown, written }
}

const rows = () =>
  [...document.querySelectorAll('[role=treeitem]')].map(
    row => row.querySelector('.workspace-file-name')?.textContent ?? '+',
  )
const row = (name: string) => screen.getByRole('treeitem', { name })
const more = (name: string) => within(row(name)).getByRole('button', { name: `${name} 能做的操作` })
const chooses = async (name: string, item: string) => {
  const button = more(name)
  act(() => button.focus())
  fireEvent.keyDown(button, { key: 'Enter', code: 'Enter' })
  fireEvent.keyUp(button, { key: 'Enter', code: 'Enter' })
  await idle()
  fireEvent.click(screen.getByRole('menuitem', { name: item }))
  await idle()
}
const types = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })
const presses = async (at: HTMLElement, key: string) => {
  fireEvent.keyDown(at, { key, code: key })
  fireEvent.keyUp(at, { key, code: key })
  await idle()
}
const chosen = () =>
  [...document.querySelectorAll('[role=treeitem][aria-selected=true]')].map(each =>
    each.getAttribute('aria-label'),
  )
const said = () => document.querySelector('#workspace-files-said')?.textContent ?? null
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await idle()
}

describe('a new directory', () => {
  it('is named in a row of its own where it goes, then stands there, chosen and with the focus', async () => {
    const { written } = await setup({ 'src/cart.ts': 'a', 'a.md': 'b' })
    await chooses('src', '新建目录')
    expect(rows()).toEqual(['src', '+', 'cart.ts', 'a.md'])
    const field = screen.getByRole('textbox', { name: '新目录的名字' })
    expect(document.activeElement).toBe(field)
    types(field, 'lib')
    await presses(field, 'Enter')
    expect(written()).toEqual([{ kind: 'make-directory' }])
    expect(rows()).toEqual(['src', 'lib', 'cart.ts', 'a.md'])
    expect(chosen()).toEqual(['lib'])
    expect(document.activeElement).toBe(row('lib'))
    expect(row('lib').getAttribute('aria-expanded')).toBe('false')
  })

  it('at the top is asked for beside the name of the workspace, and Escape gives it up', async () => {
    const { fake, written } = await setup({ 'src/cart.ts': 'a' })
    await press('新建目录')
    expect(rows()).toEqual(['+', 'src'])
    await presses(screen.getByRole('textbox'), 'Escape')
    expect(rows()).toEqual(['src'])
    expect(document.activeElement).toBe(row('src'))
    await press('新建目录')
    types(screen.getByRole('textbox'), 'docs')
    await presses(screen.getByRole('textbox'), 'Enter')
    expect(rows()).toEqual(['docs', 'src'])
    expect([written().length, fake.paths('write-file')]).toEqual([1, ['docs']])
  })

  it('of a name that is there, or that is none, says so and leaves the field to be changed', async () => {
    const { written } = await setup({ 'src/cart.ts': 'a' })
    await press('新建目录')
    const field = screen.getByRole('textbox')
    types(field, 'a/b')
    await presses(field, 'Enter')
    expect([said(), written()]).toEqual(['名字里不能有 /。', []])
    expect(field.getAttribute('aria-describedby')).toBe('workspace-files-said')
    types(field, 'src')
    expect(said()).toBeNull()
    await presses(field, 'Enter')
    expect(said()).toBe('没有建成：「src」 已经有了，换一个。')
    expect([rows(), (field as HTMLInputElement).value]).toEqual([['+', 'src'], 'src'])
  })
})

describe('another name', () => {
  it('is written over the old one in the row, and a directory stays open under it, though nobody told of the change', async () => {
    const { written } = await setup({ 'src/cart.ts': 'a' })
    fireEvent.click(row('src'))
    await idle()
    await chooses('src', '改名')
    const field = screen.getByRole('textbox', { name: '「src」的新名字' })
    expect((field as HTMLInputElement).value).toBe('src')
    types(field, 'lib')
    await presses(field, 'Enter')
    expect(written()).toEqual([
      { kind: 'move', to: 'lib', seen: { kind: 'directory', modifiedMs: 1 } },
    ])
    expect([rows(), chosen()]).toEqual([['lib', 'cart.ts'], ['lib']])
    expect(document.activeElement).toBe(row('lib'))
  })

  it('leaves what is after the last dot unmarked, and the same name changes nothing', async () => {
    const { written } = await setup({ 'cart.test.ts': 'a' })
    await chooses('cart.test.ts', '改名')
    const field = screen.getByRole<HTMLInputElement>('textbox')
    expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe('cart.test')
    await presses(field, 'Enter')
    expect([written(), rows()]).toEqual([[], ['cart.test.ts']])
    expect(document.activeElement).toBe(row('cart.test.ts'))
  })

  it('is taken when the person goes elsewhere, whose focus stays there; one that was refused is given up', async () => {
    const { fake, written } = await setup({ 'a.md': 'a', 'b.md': 'b' })
    await chooses('a.md', '改名')
    types(screen.getByRole('textbox'), 'c.md')
    const outside = screen.getByRole('button', { name: '外面' })
    act(() => outside.focus())
    await idle()
    expect([rows(), fake.held('c.md')]).toEqual([['b.md', 'c.md'], 'a'])
    expect(document.activeElement).toBe(outside)
    await chooses('b.md', '改名')
    types(screen.getByRole('textbox'), 'c.md')
    await presses(screen.getByRole('textbox'), 'Enter')
    expect(said()).toBe('没有改名：「c.md」 已经有了，换一个。')
    act(() => outside.focus())
    await idle()
    expect([rows(), said(), written().length]).toEqual([['b.md', 'c.md'], null, 2])
  })

  it('keys pressed while it is written, or on what stands in the row, move nothing in the tree', async () => {
    await setup({ 'a.md': 'a', 'b.md': 'b' })
    await chooses('a.md', '改名')
    const field = screen.getByRole('textbox')
    await presses(field, 'ArrowDown')
    await presses(field, 'Home')
    expect(document.activeElement).toBe(field)
    await presses(field, 'Escape')
    act(() => more('a.md').focus())
    await presses(more('a.md'), 'ArrowDown')
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: '改名' }))
  })
})

describe('moving', () => {
  it('asks for the path; a slash at its end puts it into that directory', async () => {
    const { fake } = await setup({ 'src/cart.ts': 'a', 'docs/a.md': 'b' })
    fireEvent.click(row('src'))
    await idle()
    await chooses('cart.ts', '移动到…')
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: '移动到哪个路径' })
    expect(document.activeElement).toBe(field)
    expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe('src/')
    types(field, 'docs/')
    await press('移到这里')
    expect(fake.held('docs/cart.ts')).toBe('a')
    expect([rows(), chosen()]).toEqual([['docs', 'a.md', 'cart.ts'], ['cart.ts']])
    expect(screen.queryByRole('form')).toBeNull()
  })

  it('says where it cannot go, and gives the row the focus back when given up', async () => {
    const { written } = await setup({ 'src/lib/a.ts': 'a', 'docs/a.md': 'b' })
    await chooses('src', '移动到…')
    const goes = async (to: string) => {
      types(screen.getByRole('textbox', { name: '移动到哪个路径' }), to)
      await press('移到这里')
      return said()
    }
    expect(await goes('src/in')).toBe('不能移进它自己里面。')
    expect(await goes('../out')).toBe('写一个这个工作区里的位置。')
    expect(written()).toEqual([])
    expect(await goes('none/src')).toBe('没有移动：没有 none 这个目录。')
    expect(await goes('docs')).toBe('没有移动：docs 已经有了，换一个。')
    await press('不移了')
    expect([said(), document.activeElement]).toEqual([null, row('src')])
  })

  it('a directory takes what is open in it along, and drafts, and what stands open in the tree', async () => {
    const identity = (path: string) => JSON.stringify(['workspace', 'wsp_1', 'wsi_1', path])
    const marks = new Map<string, unknown>([[identity('src/tax.ts'), 'drafted']])
    const relocate = vi.fn(async (from: string, to: string) => {
      if (marks.delete(from)) marks.set(to, 'drafted')
    })
    const drafts = { read: () => marks, watch: () => () => undefined, relocate }
    const { fake, shown } = await setup({ 'src/cart.ts': 'a', 'src/tax.ts': 'b' }, { drafts })
    fake.writing.changedInTree = file => fake.record('person', file)
    fireEvent.click(row('src'))
    await idle()
    fireEvent.click(row('cart.ts'))
    await idle()
    const news: unknown[] = []
    const stop = shown[0]!.watch(each => news.push(each))
    await idle()
    await chooses('src', '改名')
    types(screen.getByRole('textbox'), 'lib')
    await presses(screen.getByRole('textbox'), 'Enter')
    expect(rows()).toEqual(['lib', 'cart.ts', 'tax.ts'])
    const [moved] = news.filter(each => (each as { kind: string }).kind === 'moved')
    const { to } = moved as { to: FileSource }
    expect([to.identity, to.facts().origin]).toEqual([identity('lib/cart.ts'), 'lib/cart.ts'])
    expect(relocate).toHaveBeenCalledWith(identity('src/tax.ts'), identity('lib/tax.ts'))
    stop()
  })
})

describe('removing', () => {
  it('is confirmed in the row, that says it cannot be got back; the focus begins at not doing it', async () => {
    const { fake, written } = await setup({ 'src/cart.ts': 'a', 'a.md': 'b' })
    await chooses('src', '删除')
    const group = within(row('src'))
    expect(group.getByText('找不回来')).toBeTruthy()
    expect(document.activeElement).toBe(group.getByRole('button', { name: '取消' }))
    fireEvent.click(group.getByRole('button', { name: '取消' }))
    await idle()
    expect(document.activeElement).toBe(more('src'))
    expect(written()).toEqual([])
    await chooses('src', '删除')
    fireEvent.click(within(row('src')).getByRole('button', { name: '整个删除' }))
    expect(more('a.md')).toHaveProperty('disabled', true)
    await idle()
    expect(more('a.md')).toHaveProperty('disabled', false)
    expect(written()).toEqual([{ kind: 'remove', seen: { kind: 'directory', modifiedMs: 1 } }])
    expect([rows(), fake.held('src/cart.ts')]).toEqual([['a.md'], undefined])
    expect(document.activeElement).toBe(row('a.md'))
  })

  it('of what changed since it was asked is not done, says so, and asks anew', async () => {
    const { fake } = await setup({ 'src/cart.ts': 'a', 'a.md': 'b' })
    await chooses('a.md', '删除')
    fake.write('a.md', 'another')
    fireEvent.click(within(row('a.md')).getByRole('button', { name: '删除' }))
    await idle()
    expect(said()).toBe('没有删除：「a.md」 刚被改过。看一眼现在的样子，还要就再来一次。')
    expect(within(row('a.md')).queryByText('找不回来')).toBeNull()
    // Another program put something in it, and nobody told the tree.
    fake.writing.times.set('src', 2)
    const removes = async () => {
      await chooses('src', '删除')
      fireEvent.click(within(row('src')).getByRole('button', { name: '整个删除' }))
      await idle()
    }
    await removes()
    expect(said()).toMatch(/^没有删除：「src」 刚被改过/)
    expect(fake.held('src/cart.ts')).toBe('a')
    await removes()
    expect(fake.held('src/cart.ts')).toBeUndefined()
    await chooses('a.md', '删除')
    fake.remove('a.md')
    fireEvent.click(within(row('a.md')).getByRole('button', { name: '删除' }))
    await idle()
    expect(said()).toBe('没有删除：「a.md」 已经不在了。')
  })

  it('of which no answer came is not said to be done or not, and can be asked about', async () => {
    const { fake, written } = await setup({ 'a.md': 'a', 'b.md': 'b' })
    fake.writing.lose = 'answer'
    fake.refuse('query-write-file', () => true)
    await chooses('a.md', '删除')
    fireEvent.click(within(row('a.md')).getByRole('button', { name: '删除' }))
    await idle()
    expect(said()).toBe('不知道删掉没有：没有收到答复。')
    fake.refuse('query-write-file', () => false)
    await press('再问一次')
    expect([said(), rows(), written().length]).toEqual([null, ['b.md'], 1])
  })
})

describe('where nothing can be changed', () => {
  const buttons = () => within(screen.getByRole('tree')).queryAllByRole('button')

  it('a workspace that is only read has none of it, and says why; the other beside it has', async () => {
    await setup({ 'a.md': 'a' }, { places: [place({ writable: false })] })
    expect([buttons(), screen.queryByRole('button', { name: '新建目录' })]).toEqual([[], null])
    expect(screen.getByText('这个会话只能读它，不能在里面新建、改名、移动和删除。')).toBeTruthy()
    cleanup()
    const places = [place(), place({ instance: 'wsi_2', name: 'api', writable: false })]
    await setup({ 'a.md': 'a' }, { places })
    expect(screen.getByText(/^这个会话只能读 api，/)).toBeTruthy()
    expect(buttons().map(each => each.getAttribute('aria-label'))).toEqual([
      '新建目录',
      'a.md 能做的操作',
    ])
  })

  it('an older service has none of it, and a link has not', async () => {
    await setup({ 'a.md': 'a' }, { isOld: true })
    expect([buttons(), screen.queryByRole('button', { name: '新建目录' })]).toEqual([[], null])
    cleanup()
    await setup({ link: { kind: 'link' } })
    expect(buttons()).toEqual([])
  })

  it('what the service refuses is said in words', async () => {
    const { fake } = await setup({ 'a.md': 'a' })
    fake.writing.refuse = { outcome: 'invalid', body: { reason: 'no-access' } }
    await chooses('a.md', '删除')
    fireEvent.click(within(row('a.md')).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(said()).toBe('没有删除：服务没有写它的权限。'))
    expect(rows()).toEqual(['a.md'])
  })
})
