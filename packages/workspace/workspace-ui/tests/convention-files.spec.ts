import { afterEach, describe, expect, it, vi } from 'vitest'
import { conventionFiles, readsInTurn } from '../src/model/convention-files.ts'
import { conventionPlaces, PLACES_KEPT } from '../src/model/convention-places.ts'
import { watchDirectory } from '../src/model/convention-watch.ts'
import type { Move } from '../src/model/change-names.ts'
import type { TextStore } from '../src/model/tree-memory.ts'
import type { TreeEnd } from '../src/model/tree-writes.ts'
import type { WriteFate } from '../src/model/write-ends.ts'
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
  const aside: unknown[] = []
  const port = conventionFiles({
    ...world,
    reads: readsInTurn(world.reads),
    at: AT,
    directory,
    canWrite,
    moved: move => void moved.push(move),
    setAside: more => void aside.push(more),
  })
  return { fake, port, moved, aside, ...world }
}
const words = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const OUT = { kind: 'not-read', reason: '这个路径不在这个目录里' }
const NOT_OUT = { kind: 'not-done', reason: '这个路径不在这个目录里' }

describe('the files of one directory', () => {
  it('are read by their paths below it, whole or in part', async () => {
    const { port, fake } = here()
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
    expect(fake.asked.at(-1)?.body).toMatchObject({ from: 2, limit: 12 })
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

  it('are found by their names too, looked through as they are asked to be, or it says why not', async () => {
    const { port, fake } = here()
    expect(await port.find({ by: 'name', wanted: '退货' })).toMatchObject({
      value: { hits: [{ path: '流程/退货流程.md', kind: 'file' }], next: null },
    })
    const lookedAt = { path: '../a.md' }
    expect(await port.find({ by: 'text', wanted: 'x', after: lookedAt })).toEqual(OUT)
    await port.find({ by: 'text', wanted: 'x' })
    await port.find({ by: 'text', wanted: 'x', everything: true })
    expect(
      fake.asked.map(({ body }) => [body['pattern'], body['everything'], body['after']]),
    ).toEqual([
      [{ by: 'name', name: '退货' }, false, undefined],
      [{ by: 'text', text: 'x' }, false, undefined],
      [{ by: 'text', text: 'x' }, true, undefined],
    ])
    fake.refuse('find-files', () => true)
    expect((await port.find({ by: 'text', wanted: 'x' })).kind).toBe('not-read')
  })

  it('hands on that the one who asked does not wait any more', async () => {
    const { port, reads } = here()
    const find = vi.spyOn(reads, 'find')
    const { signal } = new AbortController()
    const { port: again } = {
      port: conventionFiles({
        ...here(),
        reads,
        at: AT,
        directory: 'docs',
        canWrite: true,
        moved: () => undefined,
        setAside: () => undefined,
      }),
    }
    await again.find({ by: 'text', wanted: 'x', signal })
    expect(find.mock.calls[0]![2]).toBe(signal)
    await port.list('.')
  })

  it('a part that ends in a later piece is read as far as it was asked for, and an empty one is empty', async () => {
    const text = `${'a'.repeat(600 * 1024)}b`
    const { port } = here({ 'docs/长.md': text })
    const part = await port.read('长.md', { from: 10, to: 600 * 1024 + 1 })
    if (part.kind !== 'read') throw new Error(part.kind)
    expect(part.value.bytes.length).toBe(600 * 1024 - 9)
    expect(words(part.value.bytes.slice(-2))).toBe('ab')
    const none = await port.read('长.md', { from: 5, to: 5 })
    expect(none.kind === 'read' && none.value.bytes.length).toBe(0)
  })

  it('one that never stops changing is said to be so, after three tries', async () => {
    const { fake, port } = here({ 'docs/长.md': 'a'.repeat(700 * 1024) })
    let count = 0
    fake.refuse('read-file', () => {
      count += 1
      if (count % 2 === 0) fake.write('docs/长.md', String(count).repeat(700 * 1024))
      return false
    })
    expect(await port.read('长.md')).toEqual({ kind: 'not-read', reason: '它一直在变，读不完' })
    expect(count).toBe(6)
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

  it('tells the host of what another wrote at that moment: the drawing hears only that its own was written', async () => {
    const { fake, port, aside } = here()
    const was = versionOf(VAULT['docs/定价规则.md'])
    fake.writing.race = '别人写的'
    fake.writing.left = '上次留下的'
    const done = await port.write('定价规则.md', '新的', was)
    expect(done).toEqual({ kind: 'done', version: versionOf('新的') })
    expect(aside).toEqual([
      [
        { what: 'overwritten', id: expect.stringMatching(/^kept-/u) },
        { what: 'leftover', id: expect.stringMatching(/^left-/u) },
      ],
    ])
    await port.write('定价规则.md', '再新的', versionOf('新的'))
    expect(aside).toHaveLength(1)
  })

  it.each([
    ['answer', { kind: 'done', version: versionOf('新的') }],
    ['write', { kind: 'not-done', reason: '服务没有收到，再试一次' }],
  ] as const)(
    'asks what became of a write of which the %s was lost, and sends it once',
    async (lost, end) => {
      const { fake, port } = here()
      fake.writing.lose = lost
      const was = versionOf(VAULT['docs/定价规则.md'])
      expect(await port.write('定价规则.md', '新的', was)).toEqual(end)
      expect(fake.paths('write-file')).toHaveLength(1)
    },
  )

  it('takes another name when the service takes none, and gives up after three', async () => {
    const { fake, port } = here()
    fake.writing.nowMs = 10
    fake.writing.passesMs = -1
    expect(await port.write('新篇.md', 'x', null)).toEqual({
      kind: 'not-done',
      reason: '这台设备的时间和服务的对不上',
    })
    const asks = fake.paths('write-file').length
    fake.writing.passesMs = 50
    fake.writing.nowMs = 10
    expect((await port.write('新篇.md', 'x', null)).kind).toBe('done')
    expect(asks).toBeGreaterThan(1)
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
    const isLink = { kind: 'not-done', reason: '这是一个链接，这里不动它' }
    expect(await port.remove('l', link)).toEqual(isLink)
    expect(await port.move('l', link, 'm')).toEqual(isLink)
    expect(await port.move('定价规则.md', older, 'b.md')).toEqual({
      kind: 'conflict',
      version: null,
    })
    expect(world.moved).toEqual([])
    expect(await port.remove('没有.md', { ...entry, name: '没有.md' })).toEqual({ kind: 'gone' })
    fake.refuse('look-at-file', () => true)
    expect((await port.remove('定价规则.md', entry)).kind).toBe('not-done')
    fake.refuse('look-at-file', () => false)
    fake.refuse('read-file', () => true)
    expect((await port.remove('定价规则.md', entry)).kind).toBe('not-done')
    expect(fake.held('docs/定价规则.md')).toBeDefined()
  })

  it('lets be a directory that came in the place of a file, and what went while it was looked at', async () => {
    const world = here()
    const { fake, port } = world
    const entry = await entryOf(world, '定价规则.md')
    fake.refuse('read-file', () => (fake.remove('docs/定价规则.md'), false))
    expect(await port.remove('定价规则.md', entry)).toEqual({ kind: 'gone' })
    fake.write('docs/定价规则.md/里面.md', 'x')
    expect(await port.remove('定价规则.md', entry)).toEqual({ kind: 'conflict', version: null })
  })

  /** What became of a change, as it is told to a drawing. */
  const NOT_ALLOWED = { kind: 'not-done', reason: '没有写这个工作区的权限' }
  it.each<readonly [WriteFate, object]>([
    [{ kind: 'absent' }, { kind: 'gone' }],
    [{ kind: 'denied' }, NOT_ALLOWED],
    [
      { kind: 'refused', reason: '太大' },
      { kind: 'not-done', reason: '太大' },
    ],
    [
      { kind: 'unavailable', reason: '满了' },
      { kind: 'not-done', reason: '满了' },
    ],
    [
      { kind: 'conflict', version: null, overwritten: null },
      { kind: 'conflict', version: null },
    ],
    [{ kind: 'unknown' }, { kind: 'unknown' }],
    [{ kind: 'forgotten' }, { kind: 'unknown' }],
    [{ kind: 'no-word' }, { kind: 'unknown' }],
  ])('a write of which became %j', async (fate, told) => {
    const { port, writes } = here()
    vi.spyOn(writes, 'put').mockResolvedValue({ kind: 'unknown' })
    vi.spyOn(writes, 'fate').mockResolvedValue(fate)
    expect(await port.write('a.md', 'x', null)).toEqual(told)
  })

  it.each<readonly [TreeEnd, object]>([
    [{ kind: 'absent' }, { kind: 'gone' }],
    [{ kind: 'denied' }, NOT_ALLOWED],
    [
      { kind: 'refused', reason: 'bad-path' },
      { kind: 'not-done', reason: '这个名字用不了' },
    ],
    [
      { kind: 'unavailable', why: '满了' },
      { kind: 'not-done', reason: '满了' },
    ],
    [{ kind: 'never-seen' }, { kind: 'not-done', reason: '服务没有收到，再试一次' }],
    [{ kind: 'unknown', id: null }, { kind: 'unknown' }],
  ])('a change of the tree of which became %j is told, and is no move', async (end, told) => {
    const world = here()
    const { port, changes, moved } = world
    const entry = await entryOf(world, '流程')
    vi.spyOn(changes, 'change').mockResolvedValue(end)
    expect(await port.makeDirectory('a')).toEqual(told)
    expect(await port.move('流程', entry, 'b')).toEqual(told)
    expect(moved).toEqual([])
  })

  it('moves and removes whole directories, but never the one it is of', async () => {
    const world = here()
    const { fake, port, moved } = world
    const entry = await entryOf(world, '流程')
    for (const [path, to] of [
      ['.', 'x'],
      ['流程', '.'],
    ] as const)
      expect(await port.move(path, entry, to)).toEqual(NOT_OUT)
    expect(await port.remove('.', entry)).toEqual(NOT_OUT)
    expect(moved).toEqual([])
    expect((await port.move('流程', entry, '归档')).kind).toBe('done')
    expect(fake.held('docs/归档/退货流程.md')).toBeDefined()
    const now = await entryOf(world, '归档')
    expect((await port.remove('归档', now)).kind).toBe('done')
    expect(fake.held('docs/归档/退货流程.md')).toBeUndefined()
    expect(await port.makeDirectory('定价规则.md')).toEqual({ kind: 'conflict', version: null })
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
    const stop = watchDirectory({ ...world, settled: async () => undefined }, AT, directory, {
      changed: paths => void told.push(paths),
      moved: (from, to) => void told.push(`${from} → ${String(to)}`),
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
    expect(told.splice(0)).toEqual(['a.md → b.md', ['a.md', 'b.md']])
    fake.record('agent', { kind: 'moved', from: 'docs/b.md', path: 'src/b.md' })
    fake.record('agent', { kind: 'moved', from: 'src/c.md', path: 'docs/c.md' })
    await settle()
    await settle()
    expect(told.filter(each => each !== null)).toContainEqual('b.md → null')
    expect(told).toContainEqual(['c.md'])
    stop()
    told.length = 0
    fake.record('agent', { kind: 'written', path: 'docs/a.md' })
    await settle()
    expect(told).toEqual([])
  })

  it('says that all of it may be another when the directory itself, or one above it, was changed', async () => {
    const { fake, told } = hearing('docs/流程')
    await settle()
    told.length = 0
    fake.record('agent', { kind: 'moved', from: 'docs', path: 'notes' })
    await settle()
    expect(told).toContain(null)
    told.length = 0
    fake.record('agent', { kind: 'removed', path: 'src' }, { kind: 'removed', path: 'docs' })
    await settle()
    expect(told).toContain(null)
    told.length = 0
    fake.record('agent', { kind: 'written', path: 'docs/a.md' })
    await settle()
    expect(told).toEqual([])
  })

  it('says that all of it may be another when only the record tells of what is above it', async () => {
    const { fake, told, trails } = hearing('docs/流程')
    await settle()
    await trails.readOn(AT)
    for (const file of [
      { kind: 'moved', from: 'docs', path: 'notes' },
      { kind: 'moved', from: 'docs/流程', path: 'docs/旧流程' },
      { kind: 'removed', path: 'docs' },
      { kind: 'removed', path: 'docs/流程' },
    ] as const) {
      told.length = 0
      fake.unheard('agent', file)
      await trails.readOn(AT)
      await settle()
      expect(told).toEqual([null])
    }
  })

  it('is told of what the record says was removed, or came from elsewhere, or went from here', async () => {
    const { fake, told, trails, stop } = hearing()
    await settle()
    await trails.readOn(AT)
    told.length = 0
    fake.unheard('agent', { kind: 'removed', path: 'docs/a.md' })
    fake.unheard('agent', { kind: 'removed', path: 'src/a.md' })
    fake.unheard('agent', { kind: 'moved', from: 'src/c.md', path: 'docs/c.md' })
    fake.unheard('agent', { kind: 'moved', from: 'docs/d.md', path: 'src/d.md' })
    fake.unheard('agent', { kind: 'moved', from: 'src/e.md', path: 'src/f.md' })
    await trails.readOn(AT)
    await settle()
    expect(told).toEqual([['a.md'], ['c.md'], 'd.md → null'])
    fake.unheard('agent', { kind: 'removed', path: 'docs/g.md' })
    await trails.readOn(AT)
    await settle()
    expect(told.slice(3)).toEqual([['g.md']])
    stop()
    fake.unheard('agent', { kind: 'removed', path: 'docs/h.md' })
    await trails.readOn(AT)
    await settle()
    expect(told).toHaveLength(4)
  })

  it('a move the record tells of later is told as one too, once', async () => {
    const { fake, told, trails } = hearing()
    await settle()
    await trails.readOn(AT)
    told.length = 0
    fake.unheard('agent', { kind: 'moved', from: 'docs/a.md', path: 'docs/b.md' })
    await trails.readOn(AT)
    await settle()
    expect(told).toEqual(['a.md → b.md'])
    await trails.said(AT, { from: 'docs/x.md', to: 'docs/y.md' })
    fake.record('person', { kind: 'moved', from: 'docs/x.md', path: 'docs/y.md' })
    await settle()
    await settle()
    expect(told.filter(each => each === 'x.md → y.md')).toHaveLength(1)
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
    const { places, texts } = kept()
    expect(places().read(AT, 'docs')).toBeNull()
    expect(places().keep(AT, 'docs', '定价规则.md')).toBe(true)
    expect([...texts.keys()]).toEqual(['omne.workspace.convention-places'])
    expect(places().read(AT, 'docs')).toBe('定价规则.md')
    expect(places().read(AT, '.')).toBeNull()
    expect(places().read({ ...AT, instance: 'wsi_2' }, 'docs')).toBeNull()
    expect(places().read({ ...AT, tenant: 'other' as never }, 'docs')).toBeNull()
  })

  it('takes 4 KB and no more, and those last used', () => {
    const { places } = kept()
    const all = places()
    expect(all.keep(AT, 'whole', 'x'.repeat(4_096))).toBe(true)
    expect(all.keep(AT, 'whole', 'x'.repeat(4_097))).toBe(false)
    expect(all.keep(AT, 'docs', '字'.repeat(1365))).toBe(true)
    expect(all.keep(AT, 'docs', '字'.repeat(1366))).toBe(false)
    expect(all.read(AT, 'docs')).toBe('字'.repeat(1365))
    for (let at = 0; at < PLACES_KEPT; at += 1) all.keep(AT, `d${String(at)}`, 'x')
    expect(all.read(AT, 'docs')).toBeNull()
    expect(all.read(AT, 'd0')).toBe('x')
    all.keep(AT, 'd0', 'again')
    all.keep(AT, 'last', 'x')
    expect(all.read(AT, 'd0')).toBe('again')
    expect(all.read(AT, 'd1')).toBeNull()
  })

  it('starts anew over what cannot be read, and goes on where nothing can be kept', () => {
    const { places, texts } = kept()
    places().keep(AT, 'docs', 'x')
    for (const key of texts.keys()) texts.set(key, '{')
    expect(places().read(AT, 'docs')).toBeNull()
    const row = [...texts.keys()][0]!
    const mine = JSON.stringify([AT.tenant, AT.workspace, AT.instance, 'docs'])
    for (const odd of [
      '{}',
      '3',
      `[[${JSON.stringify(mine)}, 3]]`,
      `[[${JSON.stringify(mine)}]]`,
      `[[${JSON.stringify(mine)}, "a", "b"]]`,
      '[null, "x"]',
    ]) {
      texts.set(row, odd)
      expect(places().read(AT, 'docs')).toBeNull()
      expect(places().keep(AT, 'docs', 'new')).toBe(true)
      expect(places().read(AT, 'docs')).toBe('new')
    }
    const alone = conventionPlaces()
    expect(alone.keep(AT, 'docs', 'z')).toBe(true)
    expect(alone.read(AT, 'docs')).toBe('z')
    const shut = conventionPlaces(() => {
      throw new Error('no store')
    })
    expect(shut.keep(AT, 'docs', 'y')).toBe(true)
    expect(shut.read(AT, 'docs')).toBe('y')
  })
})
