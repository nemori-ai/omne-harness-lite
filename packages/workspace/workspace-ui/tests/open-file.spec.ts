// @vitest-environment happy-dom
import type { FileSource, SourceNews } from '@omne-harness/file-view-contract'
import { expect, it } from 'vitest'
import { PART_BYTES } from '../src/model/file-parts.ts'
import { rootsOf } from '../src/model/file-tree.ts'
import { linkedPath } from '../src/model/open-file.ts'
import { fakeFiles, place, settle, tenant, versionOf } from './fixtures/fake-files.ts'
import { openerOf } from './fixtures/opener.ts'
import type { FileMention } from '../src/ports.ts'

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

function setup(files: Parameters<typeof fakeFiles>[0]) {
  const fake = fakeFiles(files)
  const shown: FileSource[] = []
  const mentioned: (() => FileMention | null)[] = []
  let session = 1
  const { open, pass } = openerOf(fake, {
    place: () => ({
      here: () => {
        const mine = session
        if (mine === 0) return null
        return ({ source, mention }) => {
          if (mine !== session) return 'left'
          mentioned.push(mention)
          shown.push(source)
          return 'opened'
        }
      },
    }),
  })
  const [root] = rootsOf(tenant, [place()])
  /** What changed is told, though nobody said who did it. */
  const tell = async () => {
    fake.tell()
    await settle()
    pass()
    await settle()
  }
  return {
    fake,
    shown,
    mentioned,
    open,
    tell,
    root: root!,
    goTo: (next: number) => (session = next),
  }
}

async function whole(source: FileSource): Promise<string> {
  const read = await source.read()
  return read.kind === 'read' ? text(read.bytes) : read.kind
}

it('a file is opened with its name and its path, read as it is now, and can be saved', async () => {
  const { fake, shown, open, root } = setup({ 'src/cart.ts': 'const total = 1' })
  expect(await open(root, 'src/cart.ts', false)).toEqual({ kind: 'opened' })
  const [source] = shown
  expect(source!.facts()).toEqual({
    name: 'cart.ts',
    origin: 'src/cart.ts',
    mediaType: 'text/x-typescript',
    bytes: 15,
    version: versionOf('const total = 1'),
    scriptsOpen: 'reading',
    access: expect.objectContaining({ kind: 'writable' }),
  })
  expect(await whole(source!)).toBe('const total = 1')
  expect(fake.paths('read-file')).toHaveLength(1)
  await open(root, 'src/cart.ts', true)
  expect(shown[1]!.identity).toBe(source!.identity)
  expect(shown[1]!.facts().origin).toBe('shop · src/cart.ts')
})

it('an open file is told as the file it is, for an agent to be pointed at', async () => {
  const { shown, mentioned, open, root } = setup({ 'src/cart.ts': 'const total = 1' })
  await open(root, 'src/cart.ts', false)
  expect(mentioned[0]!()).toEqual({
    source: 'workspace',
    identity: shown[0]!.identity,
    shown: 'cart.ts',
    within: 'shop',
  })
})

it('a long file is read in parts of one version, and any range of it alone', async () => {
  const content = 'x'.repeat(PART_BYTES) + 'y'.repeat(PART_BYTES) + 'end'
  const { shown, open, root } = setup({ 'long.txt': content })
  await open(root, 'long.txt', false)
  expect((await whole(shown[0]!)) === content).toBe(true)
  const some = await shown[0]!.read({ from: PART_BYTES * 2 - 1, to: PART_BYTES * 2 + 2 })
  expect(some.kind === 'read' && text(some.bytes)).toBe('yen')
  const past = await shown[0]!.read({ from: PART_BYTES * 2 + 1, to: PART_BYTES * 9 })
  expect(past.kind === 'read' && text(past.bytes)).toBe('nd')
})

it('an open file follows what is written: it tells of a new version once, and not of the same one', async () => {
  const { fake, shown, open, root, tell } = setup({ 'a.txt': 'old' })
  await open(root, 'a.txt', false)
  const news: SourceNews[] = []
  const stop = shown[0]!.watch(each => news.push(each))
  await settle()
  await tell()
  expect(news).toEqual([])
  fake.write('a.txt', 'new words')
  await tell()
  expect(news).toEqual([{ kind: 'changed' }])
  expect(shown[0]!.facts()).toMatchObject({ bytes: 9, version: versionOf('new words') })
  expect(await whole(shown[0]!)).toBe('new words')
  stop()
  await settle()
  expect(fake.observers()).toBe(0)
})

it('a file that changes while it is read answers that it changed, and then is the new one', async () => {
  const { fake, shown, open, root } = setup({ 'a.txt': 'x'.repeat(PART_BYTES + 1) })
  await open(root, 'a.txt', false)
  fake.write('a.txt', 'short')
  expect(await whole(shown[0]!)).toBe('changed')
  expect(await whole(shown[0]!)).toBe('short')
})

it('a file that is gone, cannot be read, or cannot be followed says so and keeps what was seen', async () => {
  const { fake, shown, open, root } = setup({ 'a.txt': 'kept' })
  await open(root, 'a.txt', false)
  const [source] = shown
  source!.watch(() => undefined)
  await settle()
  fake.remove('a.txt')
  fake.tell()
  await settle()
  expect(source!.facts()).toMatchObject({ version: versionOf('kept') })
  expect(source!.facts().doubt).toBe('这个文件不在了，看到的是它最后的样子。')
  fake.write('a.txt', { refused: 'no-access' })
  fake.tell()
  await settle()
  expect(source!.facts().doubt).toBe('现在读不到这个文件：服务没有读它的权限。')
  fake.write('a.txt', 'kept')
  fake.tell()
  await settle()
  expect(source!.facts()).not.toHaveProperty('doubt')
  fake.offline(true)
  await settle()
  expect(source!.facts().doubt).toBe('连接断了，看到的可能是旧的。连上后会自己更新。')
})

it('what cannot be opened says why; of two asked for at once only the later is opened', async () => {
  const { fake, shown, open, root, goTo } = setup({
    'a.txt': 'a',
    'b.txt': 'b',
    link: { kind: 'link' },
    huge: { refused: 'too-large' },
  })
  expect(await open(root, 'none.txt', false)).toEqual({
    kind: 'not-opened',
    reason: '它已经不在了',
    isGone: true,
  })
  expect(await open(root, 'link', false)).toMatchObject({ reason: '这是一个链接，这里不跟进去' })
  expect(await open(root, 'huge', false)).toMatchObject({ reason: '它太大了，读不过来' })
  const both = await Promise.all([open(root, 'a.txt', false), open(root, 'b.txt', false)])
  expect(both.map(each => each.kind)).toEqual(['overtaken', 'opened'])
  expect(shown.map(each => each.facts().name)).toEqual(['b.txt'])
  goTo(0)
  expect(await open(root, 'a.txt', false)).toMatchObject({ reason: '现在没有打开的会话' })
  goTo(1)
  fake.offline(true)
  expect(await open(root, 'a.txt', false)).toMatchObject({ reason: '连不上服务' })
})

it('a file asked for in one session is not opened in the one a person went to meanwhile', async () => {
  const { shown, open, root, goTo } = setup({ 'a.txt': 'a' })
  const opening = open(root, 'a.txt', false)
  goTo(2)
  expect(await opening).toEqual({ kind: 'overtaken' })
  expect(shown).toEqual([])
})

it('what could not be read is told as changed once it can be, though the version is the same', async () => {
  const { fake, shown, open, root } = setup({ 'a.txt': 'x'.repeat(PART_BYTES + 1) })
  await open(root, 'a.txt', false)
  const news: SourceNews[] = []
  const stop = shown[0]!.watch(each => news.push(each))
  await settle()
  fake.refuse('read-file', () => true)
  expect(await shown[0]!.read()).toEqual({ kind: 'unreadable', reason: '工作区暂时读不到' })
  fake.refuse('read-file', () => false)
  expect(news).toEqual([])
  fake.tell()
  await settle()
  expect(news).toEqual([{ kind: 'changed' }])
  expect((await shown[0]!.read()).kind).toBe('read')
  fake.tell()
  await settle()
  expect(news).toHaveLength(1)
  stop()
})

it('a link of a file opens the file it leads to in the same workspace', async () => {
  const { shown, open, root } = setup({ 'docs/a.md': '[b](b.md)', 'docs/b.md': '' })
  await open(root, 'docs/a.md', false)
  expect(await shown[0]!.openBeside!('b.md#part')).toEqual({ kind: 'opened' })
  expect(shown[1]!.facts().origin).toBe('docs/b.md')
  expect(await shown[0]!.openBeside!('none.md')).toEqual({
    kind: 'missing',
    reason: '打不开 docs/none.md：它已经不在了。',
  })
  expect(await shown[0]!.openBeside!('../../etc/passwd')).toEqual({
    kind: 'missing',
    reason: '这个链接没有指到这个工作区里的一个文件。',
  })
})

it('where a link leads', () => {
  const cases: [string, string, string | null][] = [
    ['a.md', 'b.md', 'b.md'],
    ['docs/a.md', './img/x%20y.png?raw=1', 'docs/img/x y.png'],
    ['docs/a.md', '../src/cart.ts', 'src/cart.ts'],
    ['docs/a.md', '/src/cart.ts', 'src/cart.ts'],
    ['docs/a.md', '..', null],
    ['a.md', '../x', null],
    ['a.md', '%E0%A4%A', null],
  ]
  for (const [from, href, to] of cases)
    expect([from, href, linkedPath(from, href)]).toEqual([from, href, to])
})

it('coming to see a tab is looking at the file it shows now, wherever that went', async () => {
  const fake = fakeFiles({ 'a.ts': 'a', 'b.ts': 'b' })
  const shown: FileSource[] = []
  const onShow: (() => void)[] = []
  const { open, fresh } = openerOf(fake, {
    place: () => ({
      here:
        () =>
        ({ source }) => (shown.push(source), 'opened'),
    }),
    drawBeside: (_ask, tell) => (onShow.push(tell), null),
  })
  const [root] = rootsOf(tenant, [place()])
  const left = async () => {
    await fresh.readOn(root!.at)
    return [...fresh.of(root!.at).keys()]
  }
  fake.record('agent', { kind: 'written', path: 'a.ts' }, { kind: 'written', path: 'b.ts' })
  await open(root!, 'a.ts', false)
  expect(await left()).toEqual(['a.ts', 'b.ts'])
  const stop = shown[0]!.watch(() => undefined)
  await settle()
  fake.remove('a.ts')
  fake.write('lib/a.ts', 'a')
  fake.record('agent', { kind: 'moved', from: 'a.ts', path: 'lib/a.ts' })
  await settle()
  await settle()
  onShow[0]!()
  await settle()
  await settle()
  expect(await left()).toEqual(['b.ts'])
  stop()
})

it.each(['answered', 'answered only when asked again'] as const)(
  'saving over what others changed is looking at it, though the tab was not come to since: %s',
  async how => {
    const fake = fakeFiles({ 'a.ts': 'theirs' })
    const shown: FileSource[] = []
    const { open, fresh } = openerOf(fake, {
      place: () => ({
        here:
          () =>
          ({ source }) => (shown.push(source), 'opened'),
      }),
    })
    const [root] = rootsOf(tenant, [place()])
    fake.record('agent', { kind: 'written', path: 'a.ts', version: versionOf('theirs') })
    await open(root!, 'a.ts', false)
    await fresh.readOn(root!.at)
    expect([...fresh.of(root!.at).keys()]).toEqual(['a.ts'])
    const { access } = shown[0]!.facts()
    if (access.kind !== 'writable') throw new Error(access.reason)
    const id = `${access.newSave()}/1`
    const request = { id, content: 'theirs and mine', expected: versionOf('theirs') }
    fake.record('person', { kind: 'written', path: 'a.ts', version: versionOf(request.content) })
    if (how !== 'answered') fake.writing.lose = 'answer'
    const answer = await access.save(request)
    const settled = how === 'answered' ? answer : await access.outcomeOf(id)
    expect(settled.kind).toBe('saved')
    await settle()
    await settle()
    expect([...fresh.of(root!.at).keys()]).toEqual([])
  },
)
