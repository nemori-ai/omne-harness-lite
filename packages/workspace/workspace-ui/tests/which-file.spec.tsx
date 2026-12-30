// @vitest-environment happy-dom
import type { FileSource } from '@omne-harness/file-view-contract'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { draftsHere, identity } from './fixtures/drafts-here.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import type { RecordedFile } from './fixtures/fake-files.ts'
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

type Past = NonNullable<NonNullable<Parameters<typeof filesBeside>[1]>['past']>
const moved = (from: string, path: string): RecordedFile => ({ kind: 'moved', from, path })
const removed = (path: string): RecordedFile => ({ kind: 'removed', path })
const written = (path: string): RecordedFile => ({ kind: 'written', path })
const textOf = async (source: FileSource) => {
  const read = await source.read()
  return read.kind === 'read' ? new TextDecoder().decode(read.bytes) : read.kind
}

const row = (name: string) => screen.getByRole('treeitem', { name })
/** Every row of a file, with what it says of a draft. */
const rows = () =>
  [...document.querySelectorAll('[data-kind=entry], [data-kind=left]')].map(each => {
    const said = each.querySelector('.workspace-file-aside')?.textContent ?? ''
    const hasDot = within(each as HTMLElement).queryByRole('img', { name: '有没存的改动' }) !== null
    return [each.querySelector('.workspace-file-name')?.textContent, hasDot, said]
  })
const opens = async (at: HTMLElement) => {
  fireEvent.click(at)
  await idle()
}

const renames = async (from: string, to: string) => {
  const more = within(row(from)).getByRole('button', { name: `${from} 能做的操作` })
  act(() => more.focus())
  fireEvent.keyDown(more, { key: 'Enter' })
  await idle()
  fireEvent.click(screen.getByRole('menuitem', { name: '改名' }))
  await idle()
  fireEvent.change(screen.getByRole('textbox'), { target: { value: to } })
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  await idle()
}

async function setup(
  files: Parameters<typeof filesBeside>[0],
  given: Parameters<typeof filesBeside>[1] = {},
) {
  const drafts = (given.drafts ?? draftsHere()) as ReturnType<typeof draftsHere>
  const beside = await filesBeside(files, { ...given, drafts })
  const { fake } = beside
  /** Done on the disk and in the record; nobody who listens is told. */
  const does = {
    move(from: string, to: string) {
      fake.slip(from, to)
      fake.unheard('agent', moved(from, to))
    },
    remove(path: string) {
      for (const each of fake.below(path)) fake.remove(each)
      fake.unheard('agent', removed(path))
    },
    /** As the service writes: another file is put in the place of the first. */
    write(path: string, content: string) {
      fake.remove(path)
      fake.write(path, content)
      fake.unheard('agent', written(path))
    },
  }
  const heard = async () => {
    act(() => fake.tell())
    await idle()
    beside.pass()
    await idle()
  }
  const typed = async (path: string) => {
    await opens(row(path))
    const tab = drafts.tab(beside.shown.at(-1)!)
    act(() => drafts.type(tab.source.identity, `my words in ${path}`))
    await idle()
    return tab
  }
  return { ...beside, drafts, does, heard, typed }
}

describe('a file that went elsewhere while nothing was heard', () => {
  it('has its tab and its draft along once it is heard again, though it went there in two steps', async () => {
    const { does, heard, typed, drafts } = await setup({ 'a.ts': 'a', 'b.ts': 'b' })
    const tab = await typed('a.ts')
    does.move('a.ts', 'lib/a.ts')
    does.move('lib', 'src')
    await heard()
    expect(tab.source.identity).toBe(identity('src/a.ts'))
    expect(tab.source.facts().doubt).toBeUndefined()
    expect(drafts.words()).toEqual(['src/a.ts: my words in a.ts'])
    expect(tab.news.filter(({ kind }) => kind === 'moved')).toHaveLength(1)
  })

  it('is followed after the connection was lost, without the person doing anything', async () => {
    const { does, fake, typed } = await setup({ 'a.ts': 'a' })
    const tab = await typed('a.ts')
    act(() => fake.offline(true))
    does.move('a.ts', 'b.ts')
    await idle()
    fake.offline(false)
    await vi.waitFor(() => expect(tab.source.identity).toBe(identity('b.ts')), 5_000)
    await idle()
    expect(tab.source.facts().doubt).toBeUndefined()
  })

  it('and whose record cannot be read, and which cannot be looked for, is said to be gone, and followed once it can', async () => {
    const { does, fake, heard, typed } = await setup({ 'a.ts': 'a' })
    const tab = await typed('a.ts')
    does.move('a.ts', 'b.ts')
    fake.refuse('read-changes', () => true)
    fake.refuse('seek-file', () => true)
    await heard()
    expect(tab.source.facts().doubt).toBe('这个文件不在了，看到的是它最后的样子。')
    fake.refuse('read-changes', () => false)
    await heard()
    expect(tab.source.identity).toBe(identity('b.ts'))
  })

  it('takes a draft along that nobody has open', async () => {
    const drafts = draftsHere('a.ts', 'src/b.ts')
    const { does, heard } = await setup({ 'a.ts': 'a', 'src/b.ts': 'b' }, { drafts })
    does.move('a.ts', 'c.ts')
    does.move('src/b.ts', 'lib/b.ts')
    await heard()
    expect(drafts.words()).toEqual(['c.ts: a.ts', 'lib/b.ts: src/b.ts'])
  })
})

describe('what a person moved here', () => {
  it('takes its tab and its draft along by itself, though no record can be read; the record later moves nothing twice', async () => {
    const drafts = draftsHere('b.ts')
    const { fake, heard, typed } = await setup({ 'a.ts': 'a', 'b.ts': 'b' }, { drafts })
    const tab = await typed('a.ts')
    fake.refuse('read-changes', () => true)
    await renames('a.ts', 'c.ts')
    await renames('b.ts', 'd.ts')
    expect(tab.source.identity).toBe(identity('c.ts'))
    expect(drafts.words()).toEqual(['c.ts: my words in a.ts', 'd.ts: b.ts'])
    fake.unheard('person', moved('a.ts', 'c.ts'))
    fake.unheard('person', moved('b.ts', 'd.ts'))
    fake.refuse('read-changes', () => false)
    await heard()
    expect(tab.source.identity).toBe(identity('c.ts'))
    expect(drafts.words()).toEqual(['c.ts: my words in a.ts', 'd.ts: b.ts'])
  })
})

describe('what a person moved here, and is told of twice', () => {
  it('stays with its draft where it went: the answer, the record and whoever tells of it count once', async () => {
    const drafts = draftsHere('src/b.ts')
    const { fake, typed } = await setup({ 'a.ts': 'a', 'src/b.ts': 'b' }, { drafts })
    fake.writing.changedInTree = file => fake.record('person', file)
    const tab = await typed('a.ts')
    await renames('a.ts', 'c.ts')
    await renames('src', 'lib')
    expect(tab.source.identity).toBe(identity('c.ts'))
    expect(drafts.words()).toEqual(['c.ts: my words in a.ts', 'lib/b.ts: src/b.ts'])
    expect(tab.news.filter(({ kind }) => kind === 'moved')).toHaveLength(1)
  })
})

describe('another file that comes where one with a draft was', () => {
  it('does not get that draft: both stand in the tree, and each opens as what it is', async () => {
    const { does, heard, typed, drafts, shown, mentions } = await setup({
      'a.ts': 'a',
      'b.ts': 'b',
    })
    ;(await typed('a.ts')).close()
    does.remove('a.ts')
    await heard()
    does.move('b.ts', 'a.ts')
    await heard()
    expect(drafts.words()).toEqual(['a.ts (apart): my words in a.ts'])
    expect(rows()).toEqual([
      ['a.ts', false, ''],
      ['a.ts', true, '原来那份的草稿'],
    ])
    const [there, left] = screen.getAllByRole('treeitem', { name: 'a.ts' })
    await opens(there!)
    expect(await textOf(shown.at(-1)!)).toBe('b')
    expect(drafts.read().has(shown.at(-1)!.identity)).toBe(false)
    await opens(left!)
    const apart = shown.at(-1)!
    expect(drafts.read().has(apart.identity)).toBe(true)
    expect(mentions.slice(-2).map(mention => mention()?.shown)).toEqual(['a.ts', undefined])
    expect(await textOf(apart)).toBe('gone')
    expect(apart.facts()).toMatchObject({ name: 'a.ts', origin: 'a.ts（原来那份）' })
    const { access } = apart.facts()
    const request = { id: 'x/1', content: 'mine', expected: 'any' }
    expect(access.kind === 'writable' && (await access.save(request)).kind).toBe('refused')
    expect(apart.saveElsewhere).toBeDefined()
  })

  it('is not put together with what is typed in the tab that is open: the tab keeps the words', async () => {
    const { does, heard, typed, drafts } = await setup({ 'a.ts': 'a', 'b.ts': 'b' })
    const tab = await typed('a.ts')
    does.remove('a.ts')
    does.move('b.ts', 'a.ts')
    await heard()
    expect(tab.news.map(({ kind }) => kind)).toEqual(['moved'])
    expect(drafts.words()).toEqual(['a.ts (apart): my words in a.ts'])
    expect(drafts.read().has(tab.source.identity)).toBe(true)
    expect(await textOf(tab.source)).toBe('gone')
  })

  it('brings its own draft along, when it has one', async () => {
    const drafts = draftsHere('a.ts', 'b.ts')
    const { does, heard } = await setup({ 'a.ts': 'a', 'b.ts': 'b' }, { drafts })
    does.remove('a.ts')
    does.move('b.ts', 'a.ts')
    await heard()
    expect(drafts.words().toSorted()).toEqual(['a.ts (apart): a.ts', 'a.ts: b.ts'])
  })

  it('in a directory that came where another was is another too', async () => {
    const drafts = draftsHere('src/a.ts')
    const { does, heard, typed } = await setup({ 'src/a.ts': 'a', 'lib/a.ts': 'b' }, { drafts })
    does.move('src/a.ts', 'old.ts')
    does.write('src/a.ts', 'c')
    await heard()
    expect(drafts.words()).toEqual(['old.ts: src/a.ts'])
    await opens(row('src'))
    ;(await typed('a.ts')).close()
    does.remove('src')
    does.move('lib', 'src')
    await heard()
    expect(drafts.words().toSorted()).toEqual([
      'old.ts: src/a.ts',
      'src/a.ts (apart): my words in a.ts',
    ])
  })

  it('while the application was closed is told from it by the record, as far as that was read here', async () => {
    const device = new Map<string, string>()
    const store = () => ({
      getItem: (key: string) => device.get(key) ?? null,
      setItem: (key: string, value: string) => void device.set(key, value),
    })
    const drafts = draftsHere()
    const { does, fake, typed } = await setup(
      { 'a.ts': 'a', 'b.ts': 'b', 'c.ts': 'c' },
      { drafts, store },
    )
    does.write('c.ts', 'cc')
    ;(await typed('a.ts')).close()
    act(() => fake.tell())
    await idle()
    cleanup()
    does.remove('a.ts')
    does.move('b.ts', 'a.ts')
    // The device says only later which drafts it has.
    const late = draftsHere()
    await setup({}, { drafts: late, store, fake })
    late.type(identity('a.ts'), 'my words in a.ts')
    await idle()
    expect(late.words()).toEqual(['a.ts (apart): my words in a.ts'])
  })

  it('may be anywhere in a record that was never read here: a draft that was left is set apart', async () => {
    const past: Past = fake => fake.unheard('agent', moved('a.ts', 'b.ts'), written('a.ts'))
    const drafts = draftsHere('a.ts', 'c.ts')
    await setup({ 'a.ts': 'a', 'b.ts': 'b', 'c.ts': 'c' }, { drafts, past })
    expect(drafts.words().toSorted()).toEqual(['a.ts (apart): a.ts', 'c.ts: c.ts'])
  })

  it('is found out before a file with a draft is opened, though nobody read the record until then', async () => {
    const { does, openHere, shown, typed, drafts } = await setup({ 'a.ts': 'a', 'b.ts': 'b' })
    ;(await typed('a.ts')).close()
    does.remove('a.ts')
    does.move('b.ts', 'a.ts')
    await openHere('a.ts')
    expect(await textOf(shown.at(-1)!)).toBe('b')
    expect(drafts.read().has(shown.at(-1)!.identity)).toBe(false)
  })

  it('is not mistaken for it when two files changed places: neither draft goes to a file it is not of', async () => {
    const drafts = draftsHere('a.ts', 'b.ts')
    const { fake, heard } = await setup({ 'a.ts': 'a', 'b.ts': 'b' }, { drafts })
    fake.slip('a.ts', 't.ts')
    fake.slip('b.ts', 'a.ts')
    fake.slip('t.ts', 'b.ts')
    fake.unheard('agent', moved('a.ts', 't.ts'), moved('b.ts', 'a.ts'), moved('t.ts', 'b.ts'))
    await heard()
    expect(drafts.words().toSorted()).toEqual(['a.ts: b.ts', 'b.ts (apart): a.ts'])
  })

  it('is what the person themselves puts there: the tab goes on with that', async () => {
    const { fake, heard, typed, drafts, asks } = await setup({ 'a.ts': 'a' })
    const tab = await typed('a.ts')
    fake.remove('a.ts')
    await heard()
    const answer = tab.source.saveElsewhere!('my words')
    const ask = asks.at(-1)!
    await idle()
    const saving = ask.put()
    await saving
    await heard()
    expect(await answer).toMatchObject({ kind: 'saved' })
    expect(tab.news.filter(({ kind }) => kind === 'moved')).toEqual([])
    expect(drafts.words()).toEqual(['a.ts: my words in a.ts'])
  })

  it('without a record is told by what it holds: the same is the same file, anything else is another', async () => {
    const { fake, heard, typed, drafts } = await setup({ 'a.ts': 'a', 'b.ts': 'b' })
    const tab = await typed('a.ts')
    fake.remove('a.ts')
    await heard()
    expect(tab.source.facts().doubt).toMatch(/不在了/u)
    fake.write('a.ts', 'a')
    await heard()
    expect([tab.source.facts().doubt, drafts.words()]).toEqual([
      undefined,
      ['a.ts: my words in a.ts'],
    ])
    tab.close()
    await heard()
    expect(drafts.words()).toEqual(['a.ts: my words in a.ts'])
    const again = await typed('a.ts')
    fake.remove('a.ts')
    await heard()
    fake.write('a.ts', 'b')
    await heard()
    expect(drafts.words()).toEqual(['a.ts (apart): my words in a.ts'])
    expect(await textOf(again.source)).toBe('gone')
  })

  it('without a record, and with nothing open, is another once the tree has shown the first to be gone', async () => {
    const drafts = draftsHere('a.ts')
    const { fake, heard } = await setup({ 'a.ts': 'a' }, { drafts })
    fake.remove('a.ts')
    await heard()
    expect(rows()).toEqual([['a.ts', true, '文件没了，草稿还在']])
    fake.write('a.ts', 'b')
    await heard()
    expect(rows()).toEqual([
      ['a.ts', false, ''],
      ['a.ts', true, '原来那份的草稿'],
    ])
  })
})

describe('what is no reason to take a draft from its file', () => {
  it('a tab without one shows what is there now', async () => {
    const { does, heard, shown } = await setup({ 'a.ts': 'a', 'b.ts': 'b' })
    await opens(row('a.ts'))
    const tab = draftsHere().tab(shown[0]!)
    does.remove('a.ts')
    does.move('b.ts', 'a.ts')
    await heard()
    expect(tab.source.identity).toBe(identity('a.ts'))
    expect(await textOf(tab.source)).toBe('b')
    expect(tab.source.facts().doubt).toBeUndefined()
  })

  it('what happened there before the file was opened', async () => {
    const past: Past = fake => {
      fake.unheard('agent', removed('a.ts'))
      fake.unheard('agent', moved('a.ts', 'b.ts'))
      fake.unheard('agent', written('a.ts'))
      fake.refuse('read-changes', () => true)
    }
    const { fake, heard, typed, drafts } = await setup({ 'a.ts': 'a', 'b.ts': 'b' }, { past })
    const tab = await typed('a.ts')
    fake.refuse('read-changes', () => false)
    await heard()
    expect(tab.source.identity).toBe(identity('a.ts'))
    tab.close()
    await idle()
    expect(drafts.words()).toEqual(['a.ts: my words in a.ts'])
  })

  it('a change of the same file, by whomever: that is for the two to be put together', async () => {
    const { does, fake, heard, typed, drafts } = await setup({ 'a.ts': 'a' })
    const tab = await typed('a.ts')
    does.write('a.ts', 'theirs')
    fake.tell({ files: ['a.ts'], moved: [], by: { kind: 'named', name: 'agent', who: 'agent' } })
    await heard()
    expect(tab.news).toEqual([{ kind: 'changed', by: 'agent' }])
    expect(await textOf(tab.source)).toBe('theirs')
    expect(drafts.words()).toEqual(['a.ts: my words in a.ts'])
  })
})

describe('a file that a command or another program moved', () => {
  it('is followed by its tab, with what is typed in it, and nothing says that it is gone', async () => {
    const { fake, heard, typed, drafts } = await setup({ 'a.ts': 'a', 'b.ts': 'b' })
    const tab = await typed('a.ts')
    fake.slip('a.ts', 'lib/other.ts')
    await heard()
    expect(tab.source.identity).toBe(identity('lib/other.ts'))
    expect(tab.source.facts().doubt).toBeUndefined()
    expect(drafts.words()).toEqual(['lib/other.ts: my words in a.ts'])
  })

  it.each(['before', 'after'] as const)(
    'and whose move is recorded only %s it was found, keeps its tab and its words: it is one move',
    async when => {
      const { fake, does, heard, typed, drafts } = await setup({ 'a.ts': 'a' })
      const tab = await typed('a.ts')
      const record = () => fake.unheard('agent', moved('a.ts', 'b.ts'))
      fake.slip('a.ts', 'b.ts')
      if (when === 'before') fake.meanwhile('seek-file', record)
      await heard()
      if (when === 'after') record()
      does.write('c.ts', 'c')
      await heard()
      expect(tab.source.identity).toBe(identity('b.ts'))
      expect(drafts.words()).toEqual(['b.ts: my words in a.ts'])
    },
  )

  it('is followed again when it goes back, and goes there once more', async () => {
    const { fake, heard, typed } = await setup({ 'a.ts': 'a' })
    const tab = await typed('a.ts')
    for (const [from, to] of [
      ['a.ts', 'b.ts'],
      ['b.ts', 'a.ts'],
      ['a.ts', 'b.ts'],
    ] as const) {
      fake.slip(from, to)
      await heard()
      expect(tab.source.identity).toBe(identity(to))
    }
  })

  it('with its directory is followed by every tab and every draft in it', async () => {
    const drafts = draftsHere('src/c.ts')
    const { fake, heard, openHere, shown } = await setup(
      { 'src/a.ts': 'a', 'src/b.ts': 'b', 'src/c.ts': 'c' },
      { drafts },
    )
    await openHere('src/a.ts')
    const one = drafts.tab(shown.at(-1)!)
    await openHere('src/b.ts')
    const two = drafts.tab(shown.at(-1)!)
    act(() => drafts.type(two.source.identity, 'typed'))
    await opens(row('src'))
    fake.slip('src', 'lib')
    await heard()
    expect([one, two].map(({ source }) => source.identity)).toEqual([
      identity('lib/a.ts'),
      identity('lib/b.ts'),
    ])
    expect(drafts.words().toSorted()).toEqual(['lib/b.ts: typed', 'lib/c.ts: src/c.ts'])
  })

  it('while the connection was lost is followed once it is back', async () => {
    const { fake, typed } = await setup({ 'a.ts': 'a' })
    const tab = await typed('a.ts')
    act(() => fake.offline(true))
    fake.slip('a.ts', 'b.ts')
    await idle()
    fake.offline(false)
    await vi.waitFor(() => expect(tab.source.identity).toBe(identity('b.ts')), 5_000)
  })

  it('while the application was closed is found by the draft that was left, and opened where it is', async () => {
    const device = new Map<string, string>()
    const store = () => ({
      getItem: (key: string) => device.get(key) ?? null,
      setItem: (key: string, value: string) => void device.set(key, value),
    })
    const { fake, typed } = await setup({ 'a.ts': 'a' }, { store })
    ;(await typed('a.ts')).close()
    await idle()
    cleanup()
    fake.slip('a.ts', 'b.ts')
    fake.write('a.ts', 'another')
    fake.remove('a.ts')
    const late = draftsHere()
    const { openHere, shown } = await setup({}, { drafts: late, store, fake })
    act(() => late.type(identity('a.ts'), 'my words in a.ts'))
    expect(await openHere('a.ts')).toEqual({ kind: 'opened' })
    expect(shown.at(-1)!.identity).toBe(identity('b.ts'))
    expect(late.words()).toEqual(['b.ts: my words in a.ts'])
  })

  it.each(['open', 'left'] as const)(
    'keeps its words when another is put where it was in the same moment: %s',
    async how => {
      const { fake, heard, openHere, shown, typed, drafts } = await setup({ 'a.ts': 'a' })
      const tab = await typed('a.ts')
      if (how === 'left') tab.close()
      fake.slip('a.ts', 'b.ts')
      fake.write('a.ts', 'another')
      await heard()
      if (how === 'left') await openHere('a.ts')
      expect(drafts.words()).toEqual(['b.ts: my words in a.ts'])
      if (how === 'open') expect(tab.source.identity).toBe(identity('b.ts'))
      else expect(await textOf(shown.at(-1)!)).toBe('another')
    },
  )

  it('is said to be gone when it is found nowhere, and is followed later if there was only no time to look', async () => {
    const drafts = draftsHere('b.ts')
    const { fake, heard, typed } = await setup(
      { 'a.ts': 'a', 'b.ts': 'b', 'c.ts': 'c' },
      { drafts },
    )
    const tab = await typed('a.ts')
    fake.tooLargeToSeek(true)
    fake.slip('a.ts', 'far/a.ts')
    fake.slip('b.ts', 'far/b.ts')
    await heard()
    expect(tab.source.facts().doubt).toBe('这个文件不在了，看到的是它最后的样子。')
    expect(rows()).toContainEqual(['b.ts', true, '文件没了，草稿还在'])
    fake.tooLargeToSeek(false)
    await heard()
    expect(tab.source.identity).toBe(identity('far/a.ts'))
    expect(drafts.words().toSorted()).toEqual(['far/a.ts: my words in a.ts', 'far/b.ts: b.ts'])
  })

  it('is not followed to a copy that holds the same, once the first is removed', async () => {
    const { fake, heard, typed, drafts } = await setup({ 'a.ts': 'a' })
    const tab = await typed('a.ts')
    fake.write('copy.ts', 'a')
    fake.remove('a.ts')
    await heard()
    expect(tab.source.identity).toBe(identity('a.ts'))
    expect(tab.source.facts().doubt).toBe('这个文件不在了，看到的是它最后的样子。')
    expect(drafts.words()).toEqual(['a.ts: my words in a.ts'])
  })
})

describe('a draft whose file is gone, when another gets its name and goes elsewhere with it', () => {
  const removes = async ({ fake, heard }: Awaited<ReturnType<typeof setup>>) => {
    fake.remove('a.ts')
    await heard()
  }

  it('is left where it was, apart from both, once the tree has shown that its file is gone', async () => {
    const drafts = draftsHere('a.ts')
    const world = await setup({ 'a.ts': 'a' }, { drafts })
    await removes(world)
    world.fake.write('a.ts', 'another')
    world.does.move('a.ts', 'b.ts')
    await world.heard()
    expect(drafts.words()).toEqual(['a.ts (apart): a.ts'])
    expect(rows()).toEqual([
      ['b.ts', false, ''],
      ['a.ts', true, '文件没了，草稿还在'],
    ])
  })

  it('is left so too when nobody saw that its file was gone', async () => {
    const drafts = draftsHere('a.ts')
    const { fake, does, heard } = await setup({ 'a.ts': 'a' }, { drafts })
    fake.remove('a.ts')
    fake.write('a.ts', 'another')
    does.move('a.ts', 'b.ts')
    await heard()
    expect(drafts.words()).toEqual(['a.ts (apart): a.ts'])
  })

  it('is left so, open or not, when the other was written by an agent', async () => {
    const drafts = draftsHere('src/b.ts')
    const { fake, does, heard, typed } = await setup({ 'a.ts': 'a', 'src/b.ts': 'b' }, { drafts })
    fireEvent.click(row('src'))
    await idle()
    await typed('a.ts')
    for (const path of ['a.ts', 'src/b.ts']) fake.remove(path)
    await heard()
    for (const path of ['a.ts', 'src/b.ts']) {
      does.write(path, 'another')
      does.move(path, `went ${path.replace('/', ' ')}`)
    }
    await heard()
    expect(drafts.words().toSorted()).toEqual([
      'a.ts (apart): my words in a.ts',
      'src/b.ts (apart): src/b.ts',
    ])
  })

  it('goes with the other when it was made of that: the tab showed it by then', async () => {
    const { fake, does, heard, drafts, shown } = await setup({ 'a.ts': 'a' })
    await opens(row('a.ts'))
    const tab = drafts.tab(shown.at(-1)!)
    fake.remove('a.ts')
    await heard()
    fake.write('a.ts', 'another')
    await heard()
    act(() => drafts.type(tab.source.identity, 'my words in the other'))
    await idle()
    does.move('a.ts', 'b.ts')
    await heard()
    expect(drafts.words()).toEqual(['b.ts: my words in the other'])
  })

  it('goes to its own file where that is, when another is where the record tells', async () => {
    const drafts = draftsHere('a.ts', 'src/b.ts')
    const { fake, does, heard, typed } = await setup({ 'a.ts': 'a', 'src/b.ts': 'b' }, { drafts })
    await typed('a.ts')
    does.move('a.ts', 't.ts')
    does.move('src/b.ts', 'u.ts')
    fake.slip('t.ts', 'own a.ts')
    fake.slip('u.ts', 'own b.ts')
    fake.write('t.ts', 'another')
    fake.write('u.ts', 'another')
    await heard()
    expect(drafts.words().toSorted()).toEqual(['own a.ts: my words in a.ts', 'own b.ts: src/b.ts'])
  })

  it('keeps its tab where it was', async () => {
    const world = await setup({ 'a.ts': 'a' })
    const tab = await world.typed('a.ts')
    await removes(world)
    world.fake.write('a.ts', 'another')
    world.does.move('a.ts', 'b.ts')
    await world.heard()
    expect(world.drafts.words()).toEqual(['a.ts (apart): my words in a.ts'])
    expect(await textOf(tab.source)).toBe('gone')
  })

  it('keeps its tab so too when nobody saw that its file was gone', async () => {
    const { fake, does, heard, typed, drafts } = await setup({ 'a.ts': 'a' })
    const tab = await typed('a.ts')
    fake.remove('a.ts')
    fake.write('a.ts', 'another')
    does.move('a.ts', 'b.ts')
    await heard()
    expect(drafts.words()).toEqual(['a.ts (apart): my words in a.ts'])
    expect(await textOf(tab.source)).toBe('gone')
  })

  it('takes its tab along after its own file was written anew', async () => {
    const { does, heard, typed, drafts } = await setup({ 'a.ts': 'a' })
    await typed('a.ts')
    does.write('a.ts', 'aa')
    does.move('a.ts', 'b.ts')
    await heard()
    expect(drafts.words()).toEqual(['b.ts: my words in a.ts'])
  })

  it('goes with its own file all the same after that was written anew, as the record tells', async () => {
    const drafts = draftsHere('a.ts')
    const { does, heard } = await setup({ 'a.ts': 'a' }, { drafts })
    does.write('a.ts', 'aa')
    does.move('a.ts', 'b.ts')
    await heard()
    expect(drafts.words()).toEqual(['b.ts: a.ts'])
  })
})
