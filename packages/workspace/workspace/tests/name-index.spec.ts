import {
  loadBasis,
  type ContentsAnswer,
  type FileNewsListener,
  type FileThing,
  type InstanceId,
  type NamesAsked,
  type NamesFound,
  type RelativePath,
  type Verification,
  type WorkspaceContents,
} from '@omne-harness/workspace-contract'
import { createNameIndex } from '@omne-harness/workspace'
import { fakeAccess, fakeWorkspaceId } from '@omne-harness/workspace/testing'
import { describe, expect, it, vi } from 'vitest'

const ALICE = fakeAccess(1)
const SHOP = 'wsi_00000000000000000000000001' as InstanceId
const DOCS = 'wsi_00000000000000000000000002' as InstanceId
const NOW = 1_000_000
const EARLIER = 10

type Entry = { kind: FileThing['kind']; at: number; isIgnored?: boolean; isBarred?: boolean }
type Disk = Map<string, Entry>

const parentOf = (path: string) => path.split('/').slice(0, -1).join('/') || '.'
const place = (path: string) => path as RelativePath

function put(disk: Disk, path: string, more: Partial<Entry> = {}): void {
  const at = more.at ?? EARLIER
  for (let up = parentOf(path); up !== '.' && !disk.has(up); up = parentOf(up))
    disk.set(up, { kind: 'directory', at })
  disk.set(path, { kind: 'file', at, ...more })
}
const change = (disk: Disk, path: string, at: number) => {
  disk.set(path, { ...(disk.get(path) ?? { kind: 'directory' }), at })
}

function diskOf(...files: string[]): Disk {
  const disk: Disk = new Map([['.', { kind: 'directory', at: EARLIER }]])
  for (const file of files) put(disk, file)
  return disk
}

const below = (path: string, start: string) => start === '.' || path.startsWith(`${start}/`)

function contentsOf(disks: Readonly<Record<string, Disk>>, page: number) {
  const calls: string[] = []
  const state: { gate: Promise<void> | null; answer: ContentsAnswer<never> | null } = {
    gate: null,
    answer: null,
  }
  const asked = async (what: string) => {
    calls.push(what)
    await state.gate
    return state.answer
  }
  const contents: Pick<WorkspaceContents, 'find' | 'list' | 'stat'> = {
    async find({ root, path }, { after, limit }) {
      const failed = await asked(`find ${path}`)
      if (failed !== null) return failed
      const disk = disks[root]!
      if (!disk.has(path)) return { kind: 'absent' }
      const all = [...disk]
        .filter(([each, { isIgnored }]) => each !== '.' && below(each, path) && isIgnored !== true)
        .toSorted(([one], [other]) => (one < other ? -1 : 1))
      const left = all.filter(([each]) => after === undefined || each > after.path)
      const hits = left.slice(0, Math.min(limit, page))
      const last = hits.at(-1)?.[0]
      return {
        kind: 'read',
        value: {
          hits: hits.map(([each, { kind }]) => ({ path: place(each), kind, line: null })),
          skipped: [],
          end:
            hits.length === left.length || last === undefined
              ? { kind: 'complete' }
              : { kind: 'more', after: { path: place(last) }, stopped: 'hits' },
        },
      }
    },
    async list({ root, path }) {
      const failed = await asked(`list ${path}`)
      if (failed !== null) return failed
      const disk = disks[root]!
      if (!disk.has(path)) return { kind: 'absent' }
      const entries = [...disk]
        .filter(([each]) => each !== '.' && parentOf(each) === path)
        .map(([each, { kind, at, isIgnored = false }]) => ({
          name: each.split('/').at(-1)!,
          ...(kind === 'link' ? { kind } : { kind, modifiedMs: at, bytes: 0 }),
          ignored: isIgnored,
        }))
      return { kind: 'read', value: { entries: entries as never, skipped: [], next: null } }
    },
    async stat({ root, path }) {
      calls.push(`stat ${path}`)
      const entry = disks[root]!.get(path)
      if (entry === undefined) return { kind: 'absent' }
      const { kind, at, isBarred } = entry
      const thing = kind === 'link' ? { kind } : { kind, modifiedMs: at, bytes: 0 }
      return { kind: 'read', value: { ...thing, ...(isBarred && { isBarred }) } as FileThing }
    },
  }
  return { contents, calls, state }
}

function setup(
  disks: Partial<Record<InstanceId, Disk>>,
  { page = 1_000, mostBytes = 1_000_000 }: { page?: number; mostBytes?: number } = {},
) {
  const listeners = new Map<InstanceId, FileNewsListener>()
  const clock = { ms: NOW }
  const refused = new Map<InstanceId, Verification>()
  const host = contentsOf(disks as Record<string, Disk>, page)
  const index = createNameIndex<string>({
    instances: {
      verify: async (_access, { instance }) =>
        refused.get(instance) ?? {
          kind: 'attachable',
          directory: instance,
          rootIdentity: '1:2',
          attachment: { instance, basis: loadBasis('unpinned') },
          evidence: { owner: 'workspace', record: 'r', revision: '1', digest: 'd' },
        },
    },
    contents: host.contents,
    news: {
      subscribe(instance, listener) {
        listeners.set(instance, listener)
        return () => listeners.delete(instance)
      },
    },
    now: () => clock.ms,
    mostBytes,
  })
  const find = (
    words: string,
    {
      instance = SHOP,
      path = '.',
      signal = new AbortController().signal,
      ...more
    }: Partial<NamesAsked & { instance: InstanceId; path: string; signal: AbortSignal }> = {},
  ) =>
    index.find(
      ALICE,
      { workspace: fakeWorkspaceId(1), instance, path },
      { opening: 'o-1', words, limit: 50, ...more },
      signal,
    )
  const found = async (...asked: Parameters<typeof find>): Promise<NamesFound> => {
    const answer = await find(...asked)
    if (answer.kind !== 'read') throw new Error(answer.kind)
    return answer.value
  }
  const paths = async (...asked: Parameters<typeof find>): Promise<string[]> =>
    [...(await found(...asked)).matches].map(({ path }) => path).toSorted()
  const readable = (all: readonly RelativePath[]) =>
    index.readable(ALICE, { workspace: fakeWorkspaceId(1), instance: SHOP, path: '.' }, all)
  const known = (...names: string[]) =>
    index.known(
      ALICE,
      { workspace: fakeWorkspaceId(1), instance: SHOP, path: '.' },
      new Set(names),
      [place('except')],
    )
  return { index, clock, find, found, paths, readable, known, listeners, refused, ...host }
}

describe('what is found', () => {
  const files = ['src/cart.ts', 'src/MyCart.tsx', 'cart/index.ts', 'docs/notes.md']

  it('is told by the start of a name, in a name, or in a path, whatever the case', async () => {
    const { found } = setup({ [SHOP]: diskOf(...files) })
    const { matches, isAll } = await found('CART')
    expect(isAll).toBe(true)
    expect(
      Object.fromEntries([...matches].map(({ path, matched, kind }) => [path, [matched, kind]])),
    ).toEqual({
      cart: ['name-start', 'directory'],
      'src/cart.ts': ['name-start', 'file'],
      'src/MyCart.tsx': ['name', 'file'],
      'cart/index.ts': ['path', 'file'],
    })
  })

  it.each([
    ['src ts', ['src/cart.ts', 'src/MyCart.tsx']],
    ['src/ca', ['src/cart.ts']],
    ['rc/', ['src/cart.ts', 'src/MyCart.tsx']],
    ['cart notes', []],
  ])('has every part of %j', async (words, expected) => {
    const { paths } = setup({ [SHOP]: diskOf(...files) })
    expect(await paths(words)).toEqual(expected.toSorted())
  })

  it('is one for two spellings of a letter', async () => {
    const { paths } = setup({ [SHOP]: diskOf('cafe\u0301.md') })
    expect(await paths('caf\u00e9')).toEqual(['cafe\u0301.md'])
  })

  it('below a directory is matched by what stands under it', async () => {
    const { paths } = setup({ [SHOP]: diskOf('cart/index.ts', 'cart/old/cart.ts') })
    expect(await paths('cart', { below: place('cart') })).toEqual(['cart/old/cart.ts'])
    expect(await paths('cart', { path: 'cart' })).toEqual(['cart/old/cart.ts'])
  })

  it('is not what is ignored, and tells links', async () => {
    const disk = diskOf('src/cart.ts')
    put(disk, 'dist/cart.js', { isIgnored: true })
    put(disk, 'cart-link', { kind: 'link' })
    const { found } = setup({ [SHOP]: disk })
    expect([...(await found('cart')).matches].map(({ path, kind }) => [path, kind])).toEqual([
      ['cart-link', 'link'],
      ['src/cart.ts', 'file'],
    ])
  })

  it('may be read only while it is there and nothing bars it', async () => {
    const disk = diskOf('a.ts', 'b.ts', 'c.ts')
    change(disk, 'b.ts', EARLIER)
    disk.set('b.ts', { ...disk.get('b.ts')!, isBarred: true })
    const { found, readable, paths, refused } = setup({ [SHOP]: disk })
    const { holding } = await found('ts')
    disk.delete('c.ts')
    const all = ['a.ts', 'b.ts', 'c.ts'].map(place)
    expect(await readable(all)).toEqual({ kind: 'read', value: new Set(['a.ts']) })
    expect(await paths('ts')).toEqual(['a.ts', 'b.ts'])
    expect(holding(new Set(['a.ts', 'z.ts']))).toEqual(new Set(['a.ts']))
    expect(holding(new Set(['a.ts', 'b.ts']), [place('a.ts')])).toEqual(new Set(['b.ts']))
    refused.set(SHOP, { kind: 'not-permitted' })
    expect(await readable(all)).toEqual({ kind: 'not-permitted' })
  })
})

describe('what is held', () => {
  it('is read once for every letter of one opening', async () => {
    const { paths, calls } = setup({ [SHOP]: diskOf('src/cart.ts') }, { page: 1 })
    await paths('c')
    const before = calls.length
    expect(await paths('ca')).toEqual(['src/cart.ts'])
    expect(calls.length).toBe(before)
  })

  it('answers with what is read so far, and says that it is not all', async () => {
    const { found, state } = setup({ [SHOP]: diskOf('a.ts', 'b.ts') }, { page: 1 })
    const late = new AbortController()
    let open = (): void => {}
    state.gate = new Promise(resolve => (open = resolve))
    const asked = found('ts', { signal: late.signal })
    late.abort()
    const partial = await asked
    expect([[...partial.matches], partial.isAll]).toEqual([[], false])
    open()
    state.gate = null
    const whole = await found('ts')
    expect([[...whole.matches].length, whole.isAll]).toEqual([2, true])
  })

  it('lists again at the next opening only the directories that changed', async () => {
    const disk = diskOf('src/cart.ts', 'docs/notes.md', 'old/gone.ts')
    const { paths, calls } = setup({ [SHOP]: disk })
    await paths('')
    put(disk, 'src/deep/new.ts')
    change(disk, 'src', NOW - 5_000)
    disk.delete('old/gone.ts')
    disk.delete('old')
    change(disk, '.', NOW - 5_000)
    expect(await paths('new')).toEqual([])
    calls.length = 0
    expect(await paths('ts', { opening: 'o-2' })).toEqual(['src/cart.ts', 'src/deep/new.ts'])
    expect(calls.filter(call => call.startsWith('list'))).toEqual(['list .', 'list src'])
  })

  it('looks once more at a directory that changed at about the moment it was read', async () => {
    const disk = diskOf('src/cart.ts')
    change(disk, 'src', NOW)
    const { paths } = setup({ [SHOP]: disk })
    await paths('')
    put(disk, 'src/late.ts')
    expect(await paths('late', { opening: 'o-2' })).toEqual(['src/late.ts'])
  })

  it('finds a file told of as new within the same opening', async () => {
    const disk = diskOf('src/cart.ts')
    const { paths, listeners, calls } = setup({ [SHOP]: disk })
    await paths('')
    put(disk, 'src/coupon.ts')
    calls.length = 0
    listeners.get(SHOP)!.changed({ files: [place('src/coupon.ts')], moved: [], by: null })
    expect(await paths('coupon')).toEqual(['src/coupon.ts'])
    expect(calls.filter(call => call.startsWith('list'))).toEqual(['list src'])
  })

  it('finds a file told of as new in a directory that is new too', async () => {
    const disk = diskOf('src/cart.ts')
    const { paths, listeners } = setup({ [SHOP]: disk })
    await paths('')
    put(disk, 'src/deep/er/coupon.ts')
    listeners.get(SHOP)!.changed({ files: [place('src/deep/er/coupon.ts')], moved: [], by: null })
    expect(await paths('coupon')).toEqual(['src/deep/er/coupon.ts'])
  })

  it('looks everything over when it is told of a change and not of what', async () => {
    const disk = diskOf('src/cart.ts')
    const { paths, listeners } = setup({ [SHOP]: disk })
    await paths('')
    put(disk, 'src/coupon.ts')
    change(disk, 'src', NOW - 5_000)
    listeners.get(SHOP)!.changed(null)
    expect(await paths('coupon')).toEqual(['src/coupon.ts'])
  })

  it('does not forget what it was told while it was still reading, whoever opens the list next', async () => {
    const disk = diskOf('src/cart.ts', 'z.ts')
    const { paths, find, listeners, state, calls } = setup({ [SHOP]: disk }, { page: 1 })
    const gate = () => {
      let open = (): void => {}
      state.gate = new Promise(resolve => (open = resolve))
      return open
    }
    const late = new AbortController()
    const first = gate()
    const asked = find('new', { signal: late.signal })
    await vi.waitFor(() => expect(calls).toEqual(['find .']))
    const rest = gate()
    first()
    await vi.waitFor(() => expect(calls).toEqual(['find .', 'find .']))
    put(disk, 'a-new.ts')
    change(disk, '.', NOW)
    listeners.get(SHOP)!.changed(null)
    const another = find('new', { signal: late.signal, opening: 'o-2' })
    late.abort()
    await Promise.all([asked, another])
    rest()
    state.gate = null
    expect(await paths('new', { opening: 'o-2' })).toEqual(['a-new.ts'])
  })

  it.each([
    ['changed', (disk: Disk) => change(disk, '.gitignore', NOW - 5_000)],
    ['taken away', (disk: Disk) => disk.delete('.gitignore')],
  ])('is read anew when the rules of what is ignored are %s', async (_what, act) => {
    const disk = diskOf('.gitignore', 'src/cart.ts')
    put(disk, 'out/cart.js', { isIgnored: true })
    const { paths } = setup({ [SHOP]: disk })
    expect(await paths('cart')).toEqual(['src/cart.ts'])
    act(disk)
    put(disk, 'out/cart.js')
    expect(await paths('cart', { opening: 'o-2' })).toEqual(['out/cart.js', 'src/cart.ts'])
  })
})

describe('the names known without a search', () => {
  const NOT_KNOWN = { kind: 'read', value: null }

  it('are those held of a root looked over a moment ago, and nothing is read for them', async () => {
    const disk = diskOf('src/cart.ts', 'except/a.ts')
    const { known, paths, calls, clock, listeners, refused } = setup({ [SHOP]: disk })
    expect(await known('cart.ts')).toEqual(NOT_KNOWN)
    expect(calls).toEqual([])
    await paths('')
    calls.length = 0
    const both = { kind: 'read', value: new Set(['cart.ts']) }
    expect(await known('cart.ts', 'a.ts', 'none.ts')).toEqual(both)
    listeners.get(SHOP)!.changed({ files: [place('src/a.ts')], moved: [], by: null })
    expect(await known('cart.ts')).toEqual(NOT_KNOWN)
    await paths('')
    clock.ms += 60_000
    expect(await known('cart.ts')).toEqual(NOT_KNOWN)
    calls.length = 0
    await paths('', { opening: 'o-2' })
    expect(await known('cart.ts')).toEqual(both)
    refused.set(SHOP, { kind: 'not-permitted' })
    expect(await known('cart.ts')).toEqual({ kind: 'not-permitted' })
  })

  it('are not told of names that are still being read, or too many to hold', async () => {
    const { known, find, state } = setup({ [SHOP]: diskOf('a.ts') })
    let open = (): void => {}
    state.gate = new Promise(resolve => (open = resolve))
    const reading = find('a')
    expect(await known('a.ts')).toEqual(NOT_KNOWN)
    open()
    await reading
    const small = setup({ [SHOP]: diskOf('a.ts') }, { mostBytes: 10 })
    await small.paths('a')
    expect(await small.known('a.ts')).toEqual(NOT_KNOWN)
  })
})

describe('where the directory searched in is gone', () => {
  it('is told as gone, never as having nothing, and is found again once it is back', async () => {
    const disk = diskOf('app/src/cart.ts', 'z.ts')
    const { find, paths, listeners } = setup({ [SHOP]: disk })
    const within = { path: 'app' }
    expect(await paths('cart', within)).toEqual(['app/src/cart.ts'])
    const all = [...disk]
    for (const path of ['app', 'app/src', 'app/src/cart.ts']) disk.delete(path)
    listeners.get(SHOP)!.changed({ files: [place('app/src/cart.ts')], moved: [], by: null })
    listeners.get(SHOP)!.changed(null)
    expect(await find('cart', within)).toEqual({ kind: 'absent' })
    expect(await find('cart', { ...within, opening: 'o-2' })).toEqual({ kind: 'absent' })
    for (const [path, entry] of all) disk.set(path, entry)
    expect(await paths('cart', within)).toEqual(['app/src/cart.ts'])
  })
})

describe('a reading that goes on behind', () => {
  const ROOTS = [1, 2, 3, 4].map(n => `wsi_0000000000000000000000000${n}` as InstanceId)
  const gated = (state: { gate: Promise<void> | null }) => {
    let open = (): void => {}
    state.gate = new Promise(resolve => (open = resolve))
    return () => {
      state.gate = null
      open()
    }
  }

  it('is one of two at most, and the others come after', async () => {
    const { find, found, state, calls } = setup(
      Object.fromEntries(ROOTS.map(root => [root, diskOf('a.ts')])),
    )
    const open = gated(state)
    const late = AbortSignal.timeout(10)
    const asked = await Promise.all(ROOTS.map(instance => find('a', { instance, signal: late })))
    expect(calls).toEqual(['find .', 'find .'])
    expect(asked.map(each => each.kind === 'read' && each.value.isAll)).toEqual(
      ROOTS.map(() => false),
    )
    open()
    for (const instance of ROOTS) expect((await found('a', { instance })).isAll).toBe(true)
  })

  it('stops and lets go when nobody asks for it any more', async () => {
    const many = Array.from({ length: 50 }, (_, at) => `f${at}.ts`)
    const { find, paths, state, clock, calls, index } = setup(
      { [SHOP]: diskOf(...many) },
      { page: 1 },
    )
    const open = gated(state)
    await find('f', { signal: AbortSignal.timeout(5) })
    clock.ms += 11_000
    open()
    await vi.waitFor(() => expect(index.heldBytes()).toBe(0))
    expect(calls.length).toBeLessThan(5)
    expect(await paths('f49')).toEqual(['f49.ts'])
  })

  it('goes on while somebody waits, however long it takes', async () => {
    const { paths, state, clock } = setup({ [SHOP]: diskOf('a.ts', 'b.ts') }, { page: 1 })
    const open = gated(state)
    const asked = paths('ts')
    await Promise.resolve()
    clock.ms += 60_000
    open()
    expect(await asked).toEqual(['a.ts', 'b.ts'])
  })

  it('stops early at names that will never find room, and is tried again much later', async () => {
    const disk = diskOf(...'bcdefghij'.split('').map(name => `${name}/x.ts`))
    for (let at = 0; at < 300; at++) put(disk, `a/file-${String(at).padStart(3, '0')}.ts`)
    const { found, calls, clock } = setup({ [SHOP]: disk }, { page: 10, mostBytes: 10_000 })
    const isWalkedAt = async (opening: string) => (await found('no-such', { opening })).isWalked
    const first = await found('file-299')
    expect([first.isWalked, [...first.matches].map(({ path }) => path)]).toEqual([
      true,
      ['a/file-299.ts'],
    ])
    expect(calls.indexOf('list .')).toBeLessThan(15)
    expect(await isWalkedAt('o-2')).toBe(true)
    for (let at = 0; at < 300; at++) disk.delete(`a/file-${String(at).padStart(3, '0')}.ts`)
    clock.ms += 11 * 60_000
    expect(await isWalkedAt('o-3')).toBe(false)
  })

  it('keeps no list of what changed in a root it does not hold, and looks at all where too much did', async () => {
    const disk = diskOf('a.ts')
    const { paths, listeners, calls } = setup({ [SHOP]: disk })
    await paths('')
    calls.length = 0
    const files = Array.from({ length: 5_000 }, (_, at) => place(`d${at}/x.ts`))
    for (const file of files.slice(0, 10)) put(disk, file)
    change(disk, '.', NOW - 5_000)
    listeners.get(SHOP)!.changed({ files, moved: [], by: null })
    expect(await paths('x.ts')).toHaveLength(10)
    expect(calls.filter(call => call.startsWith('stat')).length).toBeLessThan(100)
  })
})

describe('the room it takes', () => {
  const many = (name: string, count: number) =>
    diskOf(...Array.from({ length: count }, (_, at) => `${name}-${String(at).padStart(3, '0')}.ts`))

  it('is made by letting go of the root searched longest ago', async () => {
    const { paths, index, calls } = setup(
      { [SHOP]: many('shop', 50), [DOCS]: many('docs', 50) },
      { mostBytes: 5_000 },
    )
    await paths('', { opening: 'o-1' })
    await paths('', { opening: 'o-2', instance: DOCS })
    expect(index.heldBytes()).toBeLessThan(5_000)
    calls.length = 0
    expect((await paths('shop', { opening: 'o-3' })).length).toBe(50)
    expect(calls).toContain('find .')
  })

  const HELP = 'wsi_00000000000000000000000003' as InstanceId
  const three = () =>
    Object.fromEntries([SHOP, DOCS, HELP].map(root => [root, many('name', 50)])) as Record<
      InstanceId,
      Disk
    >
  const roomFor = async (roots: number): Promise<number> => {
    const { paths, index } = setup(three())
    await paths('')
    return index.heldBytes() * roots
  }

  it('is made only when it is needed, and then by the root searched longest ago alone', async () => {
    const mostBytes = await roomFor(2)
    const { paths, index, calls, listeners } = setup(three(), { mostBytes })
    await paths('', { opening: 'o-1' })
    await paths('', { opening: 'o-2', instance: DOCS })
    expect([index.heldBytes(), listeners.size]).toEqual([mostBytes, 2])
    await paths('', { opening: 'o-3' })
    await paths('', { opening: 'o-4', instance: HELP })
    expect(index.heldBytes()).toBe(mostBytes)
    expect([...listeners.keys()]).toEqual([SHOP, HELP])
    calls.length = 0
    expect(await paths('name', { opening: 'o-3' })).toHaveLength(50)
    expect(calls).not.toContain('find .')
  })

  it('is not taken from what is searched together: what finds none is walked over, and nothing more is held', async () => {
    const mostBytes = await roomFor(2)
    const { found, index, listeners } = setup(three(), { mostBytes })
    const answers: NamesFound[] = []
    for (const instance of [SHOP, DOCS, HELP]) answers.push(await found('name', { instance }))
    expect(answers.map(({ isWalked, matches }) => [isWalked, [...matches].length])).toEqual([
      [false, 50],
      [false, 50],
      [true, 50],
    ])
    expect(index.heldBytes()).toBeLessThan(mostBytes * 1.1)
    index.forget({ instance: DOCS })
    expect((await found('name', { instance: HELP, opening: 'o-2' })).isWalked).toBe(false)
    expect([...listeners.keys()]).toEqual([SHOP, HELP])
  })

  it('hides no file: names too many to hold are walked over, on from where it stopped', async () => {
    const { found, index } = setup({ [SHOP]: many('shop', 120) }, { page: 30, mostBytes: 2_000 })
    const seen: string[] = []
    let after: RelativePath | undefined
    for (let pages = 0; pages < 10; pages++) {
      const { matches, next, isWalked, isAll } = await found('shop', {
        ...(after !== undefined && { after }),
      })
      expect(isWalked).toBe(true)
      seen.push(...[...matches].map(({ path }) => path))
      expect(isAll).toBe(next === null)
      if (next === null) break
      after = next
    }
    expect(new Set(seen).size).toBe(120)
    expect(seen.length).toBe(120)
    expect(index.heldBytes()).toBeLessThan(2_000)
  })

  it('does not put out what is searched together: both are found whole', async () => {
    const { found } = setup(
      { [SHOP]: many('shop', 50), [DOCS]: many('docs', 50) },
      { mostBytes: 5_000 },
    )
    const both = () =>
      Promise.all([found('ts', { limit: 60 }), found('ts', { limit: 60, instance: DOCS })])
    await both()
    const again = await both()
    expect(again.map(({ isAll, matches }) => [isAll, [...matches].length])).toEqual([
      [true, 50],
      [true, 50],
    ])
  })

  it('is given back when the instance or its workspace is no more, when its news end, and at the end', async () => {
    const { paths, index, listeners } = setup({ [SHOP]: many('shop', 5), [DOCS]: many('docs', 5) })
    await paths('')
    index.forget({ instance: DOCS })
    index.forget({ workspace: fakeWorkspaceId(2) })
    expect(listeners.size).toBe(1)
    index.forget({ instance: SHOP })
    expect([index.heldBytes(), listeners.size]).toEqual([0, 0])
    await paths('')
    index.forget({ workspace: fakeWorkspaceId(1) })
    expect([index.heldBytes(), listeners.size]).toEqual([0, 0])
    await paths('')
    listeners.get(SHOP)!.closed()
    expect(index.heldBytes()).toBe(0)
    await paths('')
    await paths('', { instance: DOCS })
    index.close()
    expect([index.heldBytes(), listeners.size]).toEqual([0, 0])
  })
})

describe('who asks', () => {
  it('is verified at every search, whatever is held', async () => {
    const { paths, find, refused, calls } = setup({ [SHOP]: diskOf('cart.ts') })
    await paths('cart')
    refused.set(SHOP, { kind: 'not-permitted' })
    calls.length = 0
    expect(await find('cart')).toEqual({ kind: 'not-permitted' })
    expect(calls).toEqual([])
  })

  it('is told that it cannot be read, and what could not be read is not held', async () => {
    const { find, paths, state } = setup({ [SHOP]: diskOf('cart.ts') })
    state.answer = { kind: 'unavailable', diagnostic: 'disk' }
    expect(await find('cart')).toEqual({ kind: 'unavailable', diagnostic: 'disk' })
    state.answer = { kind: 'replaced' }
    expect((await find('cart')).kind).toBe('instance-unavailable')
    state.answer = null
    expect(await paths('cart')).toEqual(['cart.ts'])
  })
})
