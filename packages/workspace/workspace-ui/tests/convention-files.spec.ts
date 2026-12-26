import { afterEach, describe, expect, it, vi } from 'vitest'
import { conventionFiles, readsInTurn } from '../src/model/convention-files.ts'
import { conventionPlaces, PLACES_KEPT } from '../src/model/convention-places.ts'
import { watchDirectory } from '../src/model/convention-watch.ts'
import type { Move } from '../src/model/change-names.ts'
import type { TextStore } from '../src/model/tree-memory.ts'
import { fakeFiles, settle, tenant, versionOf } from './fixtures/fake-files.ts'
import { openerOf } from './fixtures/opener.ts'

afterEach(() => vi.unstubAllGlobals())

const AT = { tenant, workspace: 'wsp_1', instance: 'wsi_1' }
const VAULT = {
  'docs/定价规则.md': '# 定价规则\n[[退货流程]]\n',
  'docs/流程/退货流程.md': '[[定价规则]]\n',
  'docs-old/定价规则.md': 'x\n',
  'src/cart.ts': 'x\n',
}

function here(
  files: Parameters<typeof fakeFiles>[0] = VAULT,
  { directory = 'docs', canWrite = true as true | string, page = 500 } = {},
) {
  vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} })
  const fake = fakeFiles(files, page)
  const world = openerOf(fake, { place: () => ({ here: () => null }) })
  const moved: Move[] = []
  const port = conventionFiles({
    ...world,
    reads: readsInTurn(world.reads),
    at: AT,
    directory,
    canWrite,
    moved: move => void moved.push(move),
  })
  return { fake, port, moved, ...world }
}
const words = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const OUT = { kind: 'not-read', reason: '这个路径不在这个目录里' }
const NOT_OUT = { kind: 'not-done', reason: '这个路径不在这个目录里' }

describe('the files of one directory', () => {
  it('are read by their paths below it, whole or in part', async () => {
    const { port } = here()
    const listed = await port.list('.')
    expect(listed).toMatchObject({
      value: { entries: [{ name: '定价规则.md' }, { name: '流程' }] },
    })
    expect(await port.list('流程')).toMatchObject({ value: { entries: [{ name: '退货流程.md' }] } })
    const read = await port.read('定价规则.md')
    if (read.kind !== 'read') throw new Error(read.kind)
    const text = VAULT['docs/定价规则.md']
    expect(words(read.value.bytes)).toBe(text)
    expect(read.value).toMatchObject({ version: versionOf(text), size: read.value.bytes.length })
    const part = await port.read('定价规则.md', { from: 2, to: 14 })
    expect(part.kind === 'read' && words(part.value.bytes)).toBe('定价规则')
    expect(await port.read('没有.md')).toEqual({ kind: 'gone' })
  })

  it('a long one is read over several parts, and once more when it was changed midway', async () => {
    const { fake, port } = here({ 'docs/长.md': 'a'.repeat(700 * 1024) })
    const read = await port.read('长.md')
    expect(read.kind === 'read' && read.value.bytes.length).toBe(700 * 1024)
    expect(fake.paths('read-file')).toHaveLength(2)
    let count = 0
    fake.refuse('read-file', () => {
      count += 1
      if (count === 2) fake.write('docs/长.md', 'b'.repeat(600 * 1024))
      return false
    })
    const again = await port.read('长.md')
    expect(again.kind === 'read' && words(again.value.bytes)).toBe('b'.repeat(600 * 1024))
  })

  it.each(['../src/cart.ts', '/etc/passwd', '流程/../../src/cart.ts', '', 'a//b', './定价规则.md'])(
    'none is reached by %j, which leads out of it',
    async path => {
      const { fake, port } = here()
      const entry = { name: 'x', kind: 'file', bytes: 1, modifiedMs: 1, ignored: false } as const
      expect(await port.read(path)).toEqual(OUT)
      expect(await port.list(path)).toEqual(OUT)
      expect(await port.write(path, 'x', null)).toEqual(NOT_OUT)
      expect(await port.makeDirectory(path)).toEqual(NOT_OUT)
      expect(await port.remove(path, entry)).toEqual(NOT_OUT)
      expect(await port.move(path, entry, 'b.md')).toEqual(NOT_OUT)
      expect(await port.move('定价规则.md', entry, path)).toEqual(NOT_OUT)
      expect(fake.asked).toEqual([])
    },
  )

  it('are looked through below it only, and on from where it stopped', async () => {
    const { port, fake } = here()
    const found = await port.find({ by: 'text', wanted: '[[', limit: 1 })
    expect(found).toMatchObject({
      value: {
        hits: [{ path: '定价规则.md', line: { number: 2 } }],
        next: { path: '定价规则.md' },
      },
    })
    if (found.kind !== 'read' || found.value.next === null) throw new Error('no more')
    const rest = await port.find({ by: 'text', wanted: '[[', after: found.value.next })
    expect(rest).toMatchObject({ value: { hits: [{ path: '流程/退货流程.md' }], next: null } })
    expect(fake.paths('find-files')).toEqual(['docs', 'docs'])
  })

  it('of the whole workspace has the paths of the workspace', async () => {
    const { port } = here(VAULT, { directory: '.' })
    expect((await port.read('src/cart.ts')).kind).toBe('read')
    expect((await port.find({ by: 'name', wanted: 'cart' })).kind).toBe('read')
  })
})

it('a directory of thousands is listed to its end, and all of it is read with only a few asked for at once', async () => {
  const names = Array.from({ length: 1_300 }, (_, at) => `n${String(at).padStart(4, '0')}.md`)
  const { fake, port } = here(Object.fromEntries(names.map(name => [`docs/${name}`, name])))
  const listed: string[] = []
  let after: string | null = null
  do {
    const page = await port.list('.', after)
    if (page.kind !== 'read') throw new Error(page.kind)
    listed.push(...page.value.entries.map(({ name }) => name))
    after = page.value.next
  } while (after !== null)
  expect(listed).toEqual(names)
  let [asking, most] = [0, 0]
  const { 'read-file': answer } = fake.client
  Object.assign(fake.client, {
    'read-file': async (...asked: Parameters<typeof answer>) => {
      most = Math.max(most, (asking += 1))
      const read = await answer(...asked)
      asking -= 1
      return read
    },
  })
  const read = await Promise.all(listed.map(name => port.read(name)))
  expect(read.every(({ kind }) => kind === 'read')).toBe(true)
  expect(most).toBe(12)
  expect(asking).toBe(0)
})

describe('changing the files of one directory', () => {
  const entryOf = async ({ port }: ReturnType<typeof here>, name: string) => {
    const listed = await port.list('.')
    if (listed.kind !== 'read') throw new Error(listed.kind)
    return listed.value.entries.find(each => each.name === name)!
  }

  it('is over the version that was read, and nothing is written over another', async () => {
    const { fake, port } = here()
    const was = versionOf(VAULT['docs/定价规则.md'])
    expect(await port.write('定价规则.md', '新的', was)).toEqual({
      kind: 'done',
      version: versionOf('新的'),
    })
    expect(fake.held('docs/定价规则.md')).toBe('新的')
    expect(await port.write('定价规则.md', '旧的', was)).toEqual({
      kind: 'conflict',
      version: versionOf('新的'),
    })
    expect(await port.write('定价规则.md', 'x', null)).toMatchObject({ kind: 'conflict' })
    expect((await port.write('新篇.md', 'x', null)).kind).toBe('done')
    expect(fake.held('docs/新篇.md')).toBe('x')
  })

  it('makes, moves and removes, and a move is told to whatever is open', async () => {
    const world = here()
    const { fake, port, moved } = world
    expect(await port.makeDirectory('归档')).toEqual({ kind: 'done', version: null })
    const entry = await entryOf(world, '定价规则.md')
    expect((await port.move('定价规则.md', entry, '价格怎么算.md')).kind).toBe('done')
    expect(moved).toEqual([{ from: 'docs/定价规则.md', to: 'docs/价格怎么算.md' }])
    const now = await entryOf(world, '价格怎么算.md')
    expect((await port.remove('价格怎么算.md', now)).kind).toBe('done')
    expect(fake.held('docs/价格怎么算.md')).toBeUndefined()
  })

  it('lets be what came in the place of what was listed, and links', async () => {
    const world = here()
    const { fake, port } = world
    const entry = await entryOf(world, '定价规则.md')
    const older = { ...entry, modifiedMs: 7 } as typeof entry
    expect(await port.remove('定价规则.md', older)).toEqual({ kind: 'conflict', version: null })
    const link = { name: 'l', kind: 'link', ignored: false } as const
    expect((await port.remove('l', link)).kind).toBe('not-done')
    expect(fake.held('docs/定价规则.md')).toBeDefined()
  })

  it('is refused with the reason where the person cannot write', async () => {
    const { fake, port } = here(VAULT, { canWrite: '这个会话只能读它' })
    const no = { kind: 'not-done', reason: '这个会话只能读它' }
    expect(await port.write('a.md', 'x', null)).toEqual(no)
    expect(await port.makeDirectory('a')).toEqual(no)
    expect(fake.asked).toEqual([])
  })
})

describe('what happens in one directory', () => {
  function hearing(directory = 'docs') {
    const world = here(VAULT, { directory })
    const told: unknown[] = []
    const stop = watchDirectory(world, AT, directory, {
      changed: paths => void told.push(paths),
      moved: (from, to) => void told.push([from, to]),
    })
    return { ...world, told, stop }
  }

  it('is told by the names it has there, a move first, and nothing of what is elsewhere', async () => {
    const { fake, told, stop } = hearing()
    await settle()
    expect(told.splice(0)).toEqual([null])
    fake.record('agent', { kind: 'written', path: 'docs/a.md' })
    fake.record('agent', { kind: 'written', path: 'docs-old/a.md' })
    await settle()
    expect(told.splice(0)).toEqual([['a.md']])
    fake.record('agent', { kind: 'moved', from: 'docs/a.md', path: 'docs/b.md' })
    await settle()
    await settle()
    expect(told.splice(0)).toEqual([['a.md', 'b.md'], ['b.md']])
    fake.record('agent', { kind: 'moved', from: 'docs/b.md', path: 'src/b.md' })
    fake.record('agent', { kind: 'moved', from: 'src/c.md', path: 'docs/c.md' })
    await settle()
    await settle()
    expect(told.filter(each => each !== null)).toContainEqual(['b.md', null])
    expect(told).toContainEqual(['c.md'])
    stop()
    told.length = 0
    fake.record('agent', { kind: 'written', path: 'docs/a.md' })
    await settle()
    expect(told).toEqual([])
  })

  it('a move the record tells of later is told as one too, once', async () => {
    const { fake, told, trails } = hearing()
    await settle()
    await trails.readOn(AT)
    told.length = 0
    fake.unheard('agent', { kind: 'moved', from: 'docs/a.md', path: 'docs/b.md' })
    await trails.readOn(AT)
    await settle()
    expect(told).toEqual([['a.md', 'b.md']])
    await trails.said(AT, { from: 'docs/x.md', to: 'docs/y.md' })
    fake.record('person', { kind: 'moved', from: 'docs/x.md', path: 'docs/y.md' })
    await settle()
    await settle()
    expect(told.filter(each => JSON.stringify(each) === '["x.md","y.md"]')).toHaveLength(1)
  })
})

describe('where a person was', () => {
  const kept = () => {
    const texts = new Map<string, string>()
    const store: TextStore = {
      getItem: key => texts.get(key) ?? null,
      setItem: (key, value) => void texts.set(key, value),
    }
    return { places: () => conventionPlaces(() => store), texts }
  }

  it('is kept for each account, instance and directory on its own, and found again by a new page', () => {
    const { places } = kept()
    expect(places().read(AT, 'docs')).toBeNull()
    expect(places().keep(AT, 'docs', '定价规则.md')).toBe(true)
    expect(places().read(AT, 'docs')).toBe('定价规则.md')
    expect(places().read(AT, '.')).toBeNull()
    expect(places().read({ ...AT, instance: 'wsi_2' }, 'docs')).toBeNull()
    expect(places().read({ ...AT, tenant: 'other' as never }, 'docs')).toBeNull()
  })

  it('takes 4 KB and no more, and those last used', () => {
    const { places } = kept()
    const all = places()
    expect(all.keep(AT, 'docs', '字'.repeat(1365))).toBe(true)
    expect(all.keep(AT, 'docs', '字'.repeat(1366))).toBe(false)
    expect(all.read(AT, 'docs')).toBe('字'.repeat(1365))
    for (let at = 0; at < PLACES_KEPT; at += 1) all.keep(AT, `d${String(at)}`, 'x')
    expect(all.read(AT, 'docs')).toBeNull()
    expect(all.read(AT, 'd0')).toBe('x')
  })

  it('starts anew over what cannot be read, and goes on where nothing can be kept', () => {
    const { places, texts } = kept()
    places().keep(AT, 'docs', 'x')
    for (const key of texts.keys()) texts.set(key, '{')
    expect(places().read(AT, 'docs')).toBeNull()
    const shut = conventionPlaces(() => {
      throw new Error('no store')
    })
    expect(shut.keep(AT, 'docs', 'y')).toBe(true)
    expect(shut.read(AT, 'docs')).toBe('y')
  })
})
