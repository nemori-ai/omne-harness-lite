// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { fileReads } from '../src/model/file-reads.ts'
import { FreshMarks } from '../src/model/fresh-marks.ts'
import { FileTree, rootsOf, type TreeRow } from '../src/model/file-tree.ts'
import { letGoneGo } from '../src/model/gone-files.ts'
import { sharedFileWatch } from '../src/model/shared-watch.ts'
import { treeMemory } from '../src/model/tree-memory.ts'
import { STALE } from '../src/model/words.ts'
import { fakeFiles, place, settle, tenant } from './fixtures/fake-files.ts'

const idle = async () => {
  for (let round = 0; round < 4; round += 1) await settle()
}

function setup(
  files: Parameters<typeof fakeFiles>[0],
  given: {
    page?: number
    memory?: ReturnType<typeof treeMemory>
    fresh?: FreshMarks
    places?: readonly object[]
  } = {},
) {
  const fake = fakeFiles(files, given.page)
  const memory = given.memory ?? treeMemory()
  const roots = rootsOf(tenant, (given.places ?? [place()]) as never)
  const fresh = given.fresh ?? new FreshMarks(fake.client)
  const tree = new FileTree({ reads: fileReads(fake.client), memory, fresh }, roots)
  const stop = tree.watch(sharedFileWatch(fake.client))
  const words = (row: TreeRow): string => {
    if (row.kind === 'entry') return row.path
    if (row.kind === 'root') return `[${row.root.name}]`
    if (row.kind === 'gone') return '?'
    if (row.kind === 'left') return `${row.path}!`
    if (row.kind === 'making') return '+'
    return row.note.kind === 'not-read' ? `(${row.note.reason})` : `(${row.note.kind})`
  }
  /** What stands in the tree, as a person reads it from the top. */
  const seen = (id = tree.top): string[] =>
    tree
      .below(id)
      .flatMap(child => [
        words(tree.row(child)),
        ...(tree.expanded.includes(child) ? seen(child) : []),
      ])
  const open = async (path: string, root = roots[0]!) => {
    tree.expand([...tree.expanded, tree.idOf(root, path)])
    await idle()
  }
  /** The rows that say something in or at them was changed. */
  const marked = () =>
    [...tree.freshRows().keys()]
      .map(id => words(tree.row(id)) || id)
      .toSorted((a, b) => (a < b ? -1 : 1))
  return { fake, memory, fresh, roots, tree, seen, marked, open, stop }
}

it('reads one level at a time: directories first, then names as a person counts them', async () => {
  const { fake, seen, open } = setup({
    'b.md': '',
    'a10.md': '',
    'a9.md': '',
    'src/cart.ts': '',
    'docs/guide/start.md': '',
    'to-home': { kind: 'link' },
  })
  expect(seen()).toEqual(['(reading)'])
  await idle()
  expect(seen()).toEqual(['docs', 'src', 'a9.md', 'a10.md', 'b.md', 'to-home'])
  expect(new Set(fake.paths('list-files'))).toEqual(new Set(['.']))
  await open('docs')
  expect(seen().slice(0, 3)).toEqual(['docs', 'docs/guide', 'src'])
  expect(fake.paths('list-files')).not.toContain('docs/guide')
})

it('files that may have changed: what stands open is read again, what is shut is read when it is opened', async () => {
  const { fake, seen, open, tree } = setup({ 'src/a.ts': '', 'docs/x.md': '' })
  await idle()
  await open('src')
  await open('docs')
  tree.expand(tree.expanded.filter(id => !id.endsWith('docs')))
  fake.write('src/b.ts', '')
  fake.write('docs/y.md', '')
  fake.asked.length = 0
  fake.tell()
  await idle()
  expect(new Set(fake.paths('list-files'))).toEqual(new Set(['.', 'src']))
  expect(seen()).toEqual(['docs', 'src', 'src/a.ts', 'src/b.ts'])
  await open('docs')
  expect(seen()).toContain('docs/y.md')
})

it('a long directory comes a page at a time, and is read again as far as it was read', async () => {
  const names = Array.from({ length: 10 }, (_, at) => `f${String(at)}`)
  const { fake, tree, seen } = setup(Object.fromEntries(names.map(name => [name, ''])), { page: 4 })
  await idle()
  expect(seen()).toEqual([...names.slice(0, 4), '(more)'])
  tree.readMore(tree.top)
  await idle()
  expect(seen()).toEqual([...names.slice(0, 8), '(more)'])
  fake.remove('f0')
  fake.asked.length = 0
  fake.tell()
  await idle()
  expect(seen()).toEqual([...names.slice(1, 9), '(more)'])
  expect(fake.paths('list-files')).toHaveLength(2)
  tree.readMore(tree.top)
  await idle()
  expect(seen()).toEqual(names.slice(1))
})

it('a directory that cannot be read says why under it, and is read again on request; what was read stays', async () => {
  const { fake, tree, seen, open } = setup({ 'src/a.ts': '', shut: { refused: 'no-access' } })
  await idle()
  fake.write('src', { refused: 'no-access' })
  await open('src')
  expect(seen()).toContain('(服务没有读它的权限)')
  fake.remove('src')
  tree.retry(tree.idOf(tree.roots[0]!, 'src'))
  expect(seen()).toContain('(reading)')
  await idle()
  expect(seen()).toEqual(['src', 'src/a.ts', 'shut'])
  fake.offline(true)
  await idle()
  expect(tree.behind).toBe(STALE)
  tree.retry(tree.top)
  await idle()
  expect(seen()).toEqual(['src', 'src/a.ts', 'shut', '(连不上服务)'])
})

it('an empty workspace says so', async () => {
  const { seen } = setup({})
  await idle()
  expect(seen()).toEqual(['(empty)'])
})

it('what stood open in an instance stands open the next time; a directory that is gone is forgotten', async () => {
  const files = { 'src/lib/a.ts': '', 'docs/x.md': '' }
  const first = setup(files)
  await idle()
  await first.open('src')
  await first.open('src/lib')
  await first.open('docs')
  first.stop()
  const again = setup(files, { memory: first.memory })
  await idle()
  expect(again.seen()).toEqual(['docs', 'docs/x.md', 'src', 'src/lib', 'src/lib/a.ts'])
  again.fake.remove('src/lib/a.ts')
  again.fake.tell()
  await idle()
  again.fake.write('src/lib/a.ts', '')
  again.fake.tell()
  await idle()
  expect(again.seen()).toEqual(['docs', 'docs/x.md', 'src'])
  const other = setup(files, { memory: first.memory, places: [place({ instance: 'wsi_2' })] })
  await idle()
  expect(other.seen()).toEqual(['docs', 'src'])
})

it('several workspaces are roots of one tree, the main one first; one that cannot be used keeps its row and is not read', async () => {
  const { fake, tree, seen, roots } = setup(
    { 'src/a.ts': '', 'docs/x.md': '' },
    {
      places: [
        place(),
        place({ instance: 'wsi_2', name: 'notes', subdirectory: 'docs', writable: false }),
        place({ instance: 'wsi_3', name: 'old', standing: { kind: 'unusable', reason: '不在了' } }),
      ],
    },
  )
  await idle()
  expect(seen()).toEqual(['[shop]', 'docs', 'src', '[notes]', 'docs/x.md', '[old]'])
  expect(roots.map(root => [root.main, root.writable, root.shut])).toEqual([
    [true, true, null],
    [false, false, null],
    [false, true, '不在了'],
  ])
  expect(fake.observers()).toBe(2)
  expect(tree.placeOf(tree.below(tree.top)[1]!)).toMatchObject({ path: 'docs' })
})

it('however many look at the files of an instance, it is observed once, and as long as one looks', async () => {
  const fake = fakeFiles({ 'a.md': '' })
  const watch = sharedFileWatch(fake.client)
  const said: string[] = []
  const look = (who: string) =>
    watch(
      { tenant, workspace: 'wsp_1', instance: 'wsi_1' },
      { heard: () => said.push(who), behind: why => said.push(`${who} ${String(why)}`) },
    )
  const [first, second] = [look('a'), look('b')]
  await idle()
  expect([fake.observations(), said]).toEqual([1, ['a null', 'b null', 'a', 'b']])
  first()
  first()
  fake.tell()
  await idle()
  expect(said.slice(4)).toEqual(['b'])
  fake.offline(true)
  await idle()
  const late = look('c')
  expect(said.slice(5)).toEqual([`b ${STALE}`, `c ${STALE}`])
  second()
  late()
  await idle()
  expect(fake.observers()).toBe(0)
  fake.offline(false)
  look('d')
  await idle()
  fake.tell()
  await idle()
  expect([fake.observers(), said.at(-1)]).toEqual([1, 'd'])
})

it('puts away only the gaps it says there are, not that of a workspace out of reach', () => {
  const { roots, memory, fake } = setup({})
  const gaps = new Set(['wsi_1', 'wsi_2'])
  const fresh = {
    hasGap: ({ instance }: { instance: string }) => gaps.has(instance),
    putGapAway: ({ instance }: { instance: string }) => gaps.delete(instance),
  } as never
  const [open] = roots
  const shut = { ...open!, at: { ...open!.at, instance: 'wsi_2' }, shut: '不在了' }
  const tree = new FileTree({ reads: fileReads(fake.client), memory, fresh }, [open!, shut])
  expect(tree.hasGap).toBe(true)
  tree.putGapAway()
  expect([tree.hasGap, [...gaps]]).toEqual([false, ['wsi_2']])
})

it('one that shows a directory opens the way down to it', async () => {
  const { tree, seen, roots } = setup({ 'a/b/c/d.ts': '' })
  await idle()
  const id = tree.reveal(roots[0]!, 'a/b')
  await idle()
  await idle()
  expect(seen()).toEqual(['a', 'a/b', 'a/b/c'])
  expect(tree.placeOf(id)).toMatchObject({ path: 'a/b' })
})

it('the places looked at last are kept on this device; what cannot be read there counts as nothing', () => {
  vi.useFakeTimers()
  try {
    const kept = new Map<string, string>()
    const store = () => ({
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    })
    const memory = treeMemory(store)
    for (let at = 0; at < 60; at += 1) memory.write(`p${String(at)}`, { expanded: ['src'] })
    memory.write('p59', { top: { path: 'src/a.ts', below: 7 } })
    vi.runAllTimers()
    const again = treeMemory(store)
    expect(again.read('p59')).toEqual({ expanded: ['src'], top: { path: 'src/a.ts', below: 7 } })
    expect(again.read('p0')).toEqual({ expanded: [], top: null })
    const [key] = [...kept.keys()]
    kept.set(key!, '[["p1",{"expanded":[3],"top":null}],["p2",{"expanded":["x"],"top":null}],7]')
    const mended = treeMemory(store)
    expect([mended.read('p1'), mended.read('p2')].map(each => each.expanded)).toEqual([[], ['x']])
    kept.set(key!, 'not json')
    expect(treeMemory(store).read('p2').expanded).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})

describe('what an agent changed and the person has not looked at', () => {
  const written = (path: string) => ({ kind: 'written', path }) as const

  it('is marked at its row once that is in sight, and until then at the nearest directory over it', async () => {
    const { fake, tree, marked, open } = setup({ 'src/lib/a.ts': '', 'src/b.ts': '', 'c.md': '' })
    fake.record('agent', written('src/lib/a.ts'), written('c.md'))
    await idle()
    expect(marked()).toEqual(['c.md', 'src'])
    await open('src')
    expect(marked()).toEqual(['c.md', 'src/lib'])
    await open('src/lib')
    expect(marked()).toEqual(['c.md', 'src/lib/a.ts'])
    tree.expand(tree.expanded.filter(id => !id.endsWith('src')))
    expect(marked()).toEqual(['c.md', 'src'])
  })

  it('stands at an open directory while that is not read as far as the file', async () => {
    const names = Array.from({ length: 10 }, (_, at) => `src/f${String(at)}`)
    const files = Object.fromEntries(names.map(name => [name, '']))
    const { fake, tree, marked, open, roots } = setup(files, { page: 4 })
    fake.record('agent', written('src/f6'))
    await idle()
    await open('src')
    expect(marked()).toEqual(['src'])
    tree.readMore(tree.idOf(roots[0]!, 'src'))
    await idle()
    expect(marked()).toEqual(['src/f6'])
  })

  it('is marked where it is one of several workspaces, and nowhere when it is outside what is attached', async () => {
    const { fake, tree, marked, roots } = setup(
      { 'docs/x.md': '', 'a.md': '' },
      {
        places: [
          place({ subdirectory: 'docs' }),
          place({ instance: 'wsi_2', name: 'notes' }),
          place({
            instance: 'wsi_3',
            name: 'old',
            standing: { kind: 'unusable', reason: '不在了' },
          }),
        ],
      },
    )
    fake.record('agent', written('docs/x.md'), written('a.md'))
    await idle()
    expect(marked()).toEqual(['a.md', 'docs', 'docs/x.md'])
    tree.expand(tree.expanded.filter(id => id !== tree.idOf(roots[1]!, '.')))
    expect(marked()).toEqual(['[notes]', 'docs/x.md'])
  })

  it('is let go when a command removed it: no record says so, and its directory does not have it any more', async () => {
    const { fake, fresh, marked, open, roots } = setup({
      'src/a.ts': '',
      'src/gen/b.ts': '',
      'src/gen/c.ts': '',
      'z.md': '',
    })
    fake.record('agent', written('src/a.ts'), written('src/gen/b.ts'), written('src/gen/c.ts'))
    await idle()
    for (const path of ['src/gen/b.ts', 'src/gen/c.ts']) fake.remove(path)
    fake.tell()
    await idle()
    expect(marked()).toEqual(['src'])
    fake.refuse('look-at-file', () => true)
    await open('src')
    expect(marked()).toEqual(['src/a.ts'])
    expect(fresh.of(roots[0]!.at).size).toBe(3)
    fake.refuse('look-at-file', () => false)
    fake.asked.length = 0
    fake.tell()
    await idle()
    expect(marked()).toEqual(['src/a.ts'])
    expect([...fresh.of(roots[0]!.at).keys()]).toEqual(['src/a.ts'])
    expect(fake.paths('look-at-file')).toEqual(['src/gen'])
  })

  it('goes along to where a person moved the file, though its directory was read before the record of that', async () => {
    const { fake, fresh, roots } = setup({ 'src/a.ts': '' })
    const { at } = roots[0]!
    fake.record('agent', written('src/a.ts'))
    await fresh.readOn(at)
    fake.remove('src/a.ts')
    fake.record('person', { kind: 'moved', from: 'src/a.ts', path: 'lib/a.ts' })
    await letGoneGo({ reads: fileReads(fake.client), fresh }, { at, path: 'src', names: [] })
    expect([...fresh.of(at).keys()]).toEqual(['lib/a.ts'])
  })

  it('a directory that was moved here is looked at by opening it, and what is in it is not', async () => {
    const { fake, marked, open } = setup({ 'lib/a.ts': '', 'lib/b.ts': '' })
    fake.record('agent', written('src/a.ts'), { kind: 'moved', from: 'src', path: 'lib' })
    await idle()
    expect(marked()).toEqual(['lib'])
    await open('lib')
    expect(marked()).toEqual(['lib/a.ts'])
  })
})

it('put out of sight while cut off and seen again once connected, it no longer says it may be old', () => {
  const { tree, stop } = setup({ 'a.ts': '' })
  stop()
  const told: ((why: string | null) => void)[] = []
  const watch = sharedFileWatch({} as never, (_client, _at, { behind }) => {
    told.push(behind)
    return () => undefined
  })
  const stay = watch(tree.roots[0]!.at, { heard: () => undefined, behind: () => undefined })
  const leave = tree.watch(watch)
  told[0]!(STALE)
  expect(tree.behind).toBe(STALE)
  leave()
  told[0]!(null)
  tree.watch(watch)
  expect(tree.behind).toBeNull()
  stay()
})
