// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { draftsHere } from './fixtures/drafts-here.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { filesBeside, idle } from './fixtures/files-beside.tsx'
import { stubSight } from './fixtures/in-sight.ts'

beforeEach(() => {
  stubAnimation()
  stubSight()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

type Beside = Awaited<ReturnType<typeof filesBeside>>

const row = (name: string) => screen.getByRole('treeitem', { name })
const rows = () =>
  screen
    .getAllByRole('treeitem')
    .map(each => each.querySelector('.workspace-file-name')?.textContent ?? '+')
const more = (name: string) => within(row(name)).getByRole('button', { name: `${name} 能做的操作` })
const chooses = async (name: string, item: string) => {
  act(() => more(name).focus())
  fireEvent.keyDown(more(name), { key: 'Enter' })
  await idle()
  fireEvent.click(screen.getByRole('menuitem', { name: item }))
  await idle()
}
const field = () => screen.getByRole<HTMLInputElement>('textbox')
const types = (value: string) => fireEvent.change(field(), { target: { value } })
const enters = async () => {
  fireEvent.keyDown(field(), { key: 'Enter' })
  await idle()
}
/** Everything said above the tree of what was done in it. */
const said = () =>
  [...document.querySelectorAll('[data-inline-notice]')].map(
    each => each.querySelector('p')?.textContent,
  )
const agains = () => screen.queryAllByRole('button', { name: '再问一次' })
const asksAgain = async (index = 0) => {
  fireEvent.click(agains()[index]!)
  await idle()
}

/** It is renamed, and no answer comes back, nor to the question what became of it. */
async function renamesUnheard(
  { fake }: Beside,
  from: string,
  to: string,
  how: 'answer' | 'write' = 'answer',
) {
  fake.writing.lose = how
  fake.refuse('query-write-file', () => true)
  await chooses(from, '改名')
  types(to)
  await enters()
}

const UNKNOWN = '不知道「a.md」改了名没有：没有收到答复。'

describe('what nobody knows the end of', () => {
  it('is asked about again without a word lost of the name that is being typed', async () => {
    const beside = await filesBeside({ 'a.md': 'a', 'b.md': 'b' })
    const { fake } = beside
    await renamesUnheard(beside, 'a.md', 'c.md')
    expect(said()).toEqual([UNKNOWN])
    await chooses('b.md', '改名')
    types('half a na')
    const typing = field()
    act(() => typing.focus())
    let answers: () => void = () => undefined
    const slow = vi.spyOn(fake.client, 'query-write-file')
    const real = slow.getMockImplementation() ?? fake.client['query-write-file']
    slow.mockRestore()
    const asked = new Promise<void>(resolve => (answers = resolve))
    vi.spyOn(fake.client, 'query-write-file').mockImplementation(async (...given) => {
      await asked
      return real(...given)
    })
    fake.refuse('query-write-file', () => false)
    act(() => agains()[0]!.click())
    await idle()
    expect([field().value, document.activeElement]).toEqual(['half a na', typing])
    types('half a name')
    answers()
    await idle()
    expect([field().value, document.activeElement]).toEqual(['half a name', typing])
    expect([said(), agains()]).toEqual([[], []])
    await enters()
    expect(rows()).toEqual(['c.md', 'half a name'])
  })

  it('stays said, and can be asked, whatever else is done meanwhile; each says of what it is', async () => {
    const beside = await filesBeside({ 'a.md': 'a', 'b.md': 'b', 'd.md': 'd' })
    const { fake, goTo } = beside
    await renamesUnheard(beside, 'a.md', 'c.md')
    await renamesUnheard(beside, 'b.md', 'e.md', 'write')
    const both = [UNKNOWN, '不知道「b.md」改了名没有：没有收到答复。']
    expect(said()).toEqual(both)
    fake.writing.lose = null
    await chooses('d.md', '改名')
    types('f.md')
    await enters()
    expect([said(), fake.held('f.md')]).toEqual([both, 'd'])
    await goTo('ses_b')
    expect(said()).toEqual(both)
    await asksAgain()
    expect(said()).toEqual(both)
    fake.refuse('query-write-file', () => false)
    await asksAgain()
    expect(said()).toEqual([both[1]])
    await asksAgain()
    expect(said()).toEqual(['「b.md」没有改名：服务没有收到，再试一次。'])
    expect(agains()).toEqual([])
    expect(rows()).toEqual(['b.md', 'c.md', 'f.md'])
  })
})

describe('before a directory is removed', () => {
  const asks = async (name: string) => {
    await chooses(name, '删除')
    return within(row(name)).getByRole('group', { name: `「${name}」能做的` }).textContent
  }

  it('it is said how much is in it, and what is typed in there and not saved', async () => {
    const drafts = draftsHere('src/deep/a.ts', 'src/gone.ts', 'srcs/b.ts')
    await filesBeside(
      { 'src/deep/a.ts': 'a', 'src/b.ts': 'b', 'src/c.ts': 'c', 'srcs/b.ts': 'b', 'lib/a.ts': '' },
      { drafts },
    )
    expect(await asks('src')).toBe('里面有 3 样，2 份草稿没存，找不回来整个删除取消')
    expect(await asks('lib')).toBe('里面有 1 样，找不回来整个删除取消')
  })

  it('one that holds what git keeps is not said to be empty', async () => {
    await filesBeside({
      'repo/.git/config': 'x',
      'both/.git/config': 'x',
      'both/a.ts': 'a',
      empty: { kind: 'directory' },
    })
    expect(await asks('repo')).toBe('里面是版本记录，找不回来整个删除取消')
    expect(await asks('both')).toBe('里面有 1 样和版本记录，找不回来整个删除取消')
    expect(await asks('empty')).toBe('里面是空的整个删除取消')
  })

  it('what cannot be seen is said not to be, and many are not counted on', async () => {
    const { fake } = await filesBeside(
      { 'many/a': '', 'many/b': '', 'many/c': '', 'shut/a': '' },
      { page: 2 },
    )
    expect(await asks('many')).toBe('里面不止 2 样，找不回来整个删除取消')
    fake.refuse('list-files', ({ path }) => path === 'shut')
    expect(await asks('shut')).toBe('看不了里面有什么，找不回来整个删除取消')
  })

  it('a file whose changes are not saved says so', async () => {
    await filesBeside({ 'a.md': 'a' }, { drafts: draftsHere('a.md') })
    expect(await asks('a.md')).toBe('有草稿没存，找不回来删除取消')
  })
})
