import { expect, it } from 'vitest'
import { fileReads } from '../src/model/file-reads.ts'
import { FileSearch, type FoundFile } from '../src/model/file-search.ts'
import { rootsOf } from '../src/model/file-tree.ts'
import type { WatchInstance } from '../src/model/shared-watch.ts'
import { fakeFiles, place, settle, tenant } from './fixtures/fake-files.ts'

const idle = async () => {
  for (let round = 0; round < 6; round += 1) await settle()
}
const paths = (files: readonly FoundFile[]) => files.map(file => file.path)

function setup(files: Parameters<typeof fakeFiles>[0], places: readonly object[] = [place()]) {
  const fake = fakeFiles(files)
  const search = new FileSearch(fileReads(fake.client), rootsOf(tenant, places as never))
  return { fake, search }
}

function watched() {
  const listeners = new Set<Parameters<WatchInstance>[1]>()
  const watch: WatchInstance = (_at, listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  const tell = () => listeners.forEach(listener => listener.heard(null))
  return { watch, tell, listeners }
}

it('looks for names and for content: names that begin with it first, lines under their file', async () => {
  const { search } = setup({
    'docs/my-cart.md': 'nothing',
    'src/cart.ts': 'let cart\nlet x\nthe CART again',
    'src/page.ts': 'open cart',
  })
  search.ask(' cart ')
  expect(search.found.looking).toBe(true)
  await idle()
  const { names, contents, looking, more, skipped } = search.found
  expect(paths(names)).toEqual(['src/cart.ts', 'docs/my-cart.md'])
  expect(contents.map(file => [file.path, file.lines.map(line => line.number)])).toEqual([
    ['src/cart.ts', [1, 3]],
    ['src/page.ts', [1]],
  ])
  expect([looking, more]).toEqual([false, false])
  expect(skipped).toEqual([{ why: 'ignored', count: 2 }])
})

it('a page at a time, going on where it stopped and never twice over', async () => {
  const many = Array.from({ length: 250 }, (_, at) => `note${String(at).padStart(3, '0')}.md`)
  const { fake, search } = setup(Object.fromEntries(many.map(name => [name, ''])))
  search.ask('note')
  await idle()
  expect(paths(search.found.names)).toEqual(many.slice(0, 100))
  expect(search.found.more).toBe(true)
  search.readMore()
  search.readMore()
  await idle()
  expect(paths(search.found.names)).toEqual(many.slice(0, 200))
  search.readMore()
  await idle()
  expect(paths(search.found.names)).toEqual(many)
  expect(search.found.more).toBe(false)
  expect(
    fake.asked.filter(each => (each.body['pattern'] as { by: string }).by === 'name'),
  ).toHaveLength(3)
})

it('a new question ends the one before; an empty one clears what was found', async () => {
  const { search } = setup({ 'a.md': 'one', 'b.md': 'two' })
  search.ask('one')
  search.ask('two')
  await idle()
  expect(paths(search.found.contents)).toEqual(['b.md'])
  search.ask('')
  await idle()
  expect(search.found).toMatchObject({ query: '', names: [], contents: [], looking: false })
})

it('what is ignored is looked through when asked to', async () => {
  const { fake, search } = setup({ 'a.md': 'one' })
  search.ask('one')
  await idle()
  search.ask('one', true)
  await idle()
  expect(fake.asked.map(each => each.body['everything'])).toEqual([false, false, true, true])
  expect(search.found).toMatchObject({ everything: true, skipped: [] })
})

it('every workspace is looked through from what of it is attached; one that cannot be says why, once', async () => {
  const { fake, search } = setup({ 'docs/x.md': 'one' }, [
    place({ subdirectory: 'docs' }),
    place({ instance: 'wsi_2', name: 'old', standing: { kind: 'unusable', reason: '不在了' } }),
  ])
  search.ask('one')
  await idle()
  expect(new Set(fake.paths('find-files'))).toEqual(new Set(['docs']))
  fake.offline(true)
  search.ask('two')
  await idle()
  expect(search.found.failures).toEqual([{ name: 'shop', by: 'both', reason: '连不上服务' }])
})

it('says which of the two could not look, and what the other found stays', async () => {
  for (const by of ['name', 'text'] as const) {
    const { fake, search } = setup({ 'one.md': 'one' })
    fake.refuse('find-files', body => (body['pattern'] as { by: string }).by === by)
    search.ask('one')
    await idle()
    const { names, contents, failures } = search.found
    expect(failures).toEqual([{ name: 'shop', by, reason: '工作区暂时读不到' }])
    expect([paths(names), paths(contents)]).toEqual(
      by === 'name' ? [[], ['one.md']] : [['one.md'], []],
    )
  }
})

it('a name is found by its own signs as it is typed, and by a star', async () => {
  const { search } = setup({ 'app/[slug].tsx': '', 'app/a{b.txt': '' })
  const named = async (query: string) => {
    search.ask(query)
    await idle()
    return paths(search.found.names)
  }
  expect(await named('[slug')).toEqual(['app/[slug].tsx'])
  expect(await named('a{b')).toEqual(['app/a{b.txt'])
  expect(await named('*.tsx')).toEqual(['app/[slug].tsx'])
  expect(await named('[slug]*')).toEqual(['app/[slug].tsx'])
  expect(await named('a*b')).toEqual([])
})

it('what could not be looked through is looked through again once the server is back, and only that', async () => {
  const { fake, search } = setup({ 'one.md': 'one' })
  const { watch, tell, listeners } = watched()
  const stop = search.watch(watch)
  let lost = true
  fake.refuse('find-files', body => lost && (body['pattern'] as { by: string }).by === 'text')
  search.ask('one')
  await idle()
  expect(search.found.failures).toHaveLength(1)
  lost = false
  tell()
  await idle()
  const { names, contents, failures } = search.found
  expect([paths(names), paths(contents), failures]).toEqual([['one.md'], ['one.md'], []])
  tell()
  await idle()
  expect(fake.paths('find-files')).toHaveLength(3)
  stop()
  expect(listeners.size).toBe(0)
})

it('the word that the server is back counts though the lost request ends only after it', async () => {
  const { fake, search } = setup({ 'one.md': 'one' })
  const { watch, tell } = watched()
  search.watch(watch)
  let lost = true
  fake.refuse('find-files', () => lost)
  search.ask('one')
  tell()
  lost = false
  await idle()
  expect(search.found).toMatchObject({ failures: [], looking: false })
  expect(paths(search.found.names)).toEqual(['one.md'])
})
