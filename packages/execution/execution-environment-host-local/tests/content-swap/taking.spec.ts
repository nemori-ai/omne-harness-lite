/** Where names are exchanged in one step: what is taken is what was at the name by then, whatever that is. */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmod,
  link,
  mkdir,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SwapStep } from '../../src/content-swap/file-swap.ts'
import type { HostFileDiagnostic } from '../../src/host-files.ts'
import {
  asideIn,
  at,
  bench,
  by,
  clear,
  common,
  digestOf,
  filesOf,
  keptText,
  removeOn,
  replaceOn,
  sideNamesIn,
  text,
  type Bench,
  type Files,
} from './changing.ts'

/** Done once, right before a name is moved to a free one. */
const lastMoment = vi.hoisted(() => ({
  act: undefined as (() => Promise<unknown>) | undefined,
  after: undefined,
  async before(operation: string): Promise<void> {
    const { act } = lastMoment
    if (operation !== 'moveToFree' || act === undefined) return
    lastMoment.act = undefined
    await act()
  },
}))
vi.mock('../../src/macos-files/held-directory.ts', async original => {
  const { withFaults } = await import('./held-faults.ts')
  return withFaults(
    await original<typeof import('../../src/macos-files/held-directory.ts')>(),
    lastMoment,
  )
})

let b: Bench
let path: string
let told: HostFileDiagnostic[]

beforeEach(async ({ skip }) => {
  skip(by !== 'exchange')
  b = await bench()
  path = join(b.dir, 'note.md')
  await writeFile(path, 'before')
  told = []
})
afterEach(async () => {
  if (b !== undefined) await clear(b)
})

const refused = { kind: 'rejected', requestId: 'r', reason: 'conflict' }
const unknown = { kind: 'unknown', requestId: 'r' }

/** Files that do as told, each once, when a change has got as far as a step. */
function filesWith(acts: Partial<Record<SwapStep, () => Promise<unknown>>>) {
  const due = new Map(Object.entries(acts))
  return filesOf(b, {
    diagnose: each => void told.push(each),
    onStep: async done => {
      const act = due.get(done)
      due.delete(done)
      await act?.()
    },
  })
}

type Odd = Readonly<{ put(at: string): Promise<unknown>; isAt(at: string): Promise<boolean> }>
const odds: Readonly<Record<string, Odd>> = {
  'a directory': {
    async put(at) {
      await mkdir(at)
      await writeFile(join(at, 'in'), 'theirs')
    },
    isAt: async at => (await readFile(join(at, 'in'), 'utf8')) === 'theirs',
  },
  'a link': {
    put: at => symlink('elsewhere', at),
    isAt: async at => (await readlink(at)) === 'elsewhere',
  },
  'a file that cannot be read': {
    async put(at) {
      await writeFile(at, 'theirs')
      await chmod(at, 0)
    },
    isAt: async at => ((await stat(at)).mode & 0o777) === 0,
  },
}
const eachOdd = Object.entries(odds)
/** Another program puts its own in place of the file, as a program does: made beside it, then renamed over it. */
async function putInPlace({ put }: Odd) {
  await put(join(b.dir, 'theirs'))
  await rm(path)
  await rename(join(b.dir, 'theirs'), path)
}

const write = (files: Files) => replaceOn(files, path, 'before', 'after')
const remove = (files: Files) => removeOn(files, path, 'before')
const both = [
  ['a write', write],
  ['a removal', remove],
] as const

it.each(both)(
  'sets aside of %s the file another put in place after the check',
  async (_, change) => {
    const files = filesWith({
      checked: async () => {
        await writeFile(join(b.dir, 'theirs'), 'theirs')
        await rename(join(b.dir, 'theirs'), path)
      },
    })
    const answer = await change(files)
    expect(answer).toMatchObject({ kind: 'done' })
    expect(await keptText(files, answer)).toBe('theirs')
    expect(await sideNamesIn(b.dir)).toEqual([])
  },
)

it.each(both)(
  'answers a conflict to %s of a file that went away after the check',
  async (_, change) => {
    const files = filesWith({ checked: () => rm(path) })
    expect(await change(files)).toEqual({ ...refused, present: null })
    expect(await readdir(b.dir)).toEqual([])
  },
)

it.each(
  both.flatMap(([name, change]) =>
    eachOdd.map(([odd, made]) => [name, odd, change, made] as const),
  ),
)('puts back, of %s, %s that another put in place after the check', async (_, __, change, odd) => {
  expect(await change(filesWith({ checked: () => putInPlace(odd) }))).toEqual(refused)
  expect(await odd.isAt(path)).toBe(true)
  expect(await readdir(b.dir)).toEqual(['note.md'])
  expect(told).toEqual([])
})

it.each(both)(
  'puts back, of %s, a file that got a second name after the check',
  async (_, change) => {
    const twin = join(b.dir, 'twin')
    expect(await change(filesWith({ checked: () => link(path, twin) }))).toEqual({
      ...refused,
      present: { digest: digestOf('before'), executable: false },
    })
    expect((await stat(path)).ino).toBe((await stat(twin)).ino)
    expect(await readdir(b.dir)).toEqual(['note.md', 'twin'])
  },
)

it('sets aside what another wrote into the new content while that stood at the name', async () => {
  const files = filesWith({
    checked: () => putInPlace(odds['a link']!),
    swapped: () => writeFile(path, 'their words'),
  })
  const answer = await write(files)
  expect(await readlink(path)).toBe('elsewhere')
  expect(await readdir(b.dir)).toEqual(['note.md'])
  const [id = ''] = await readdir(asideIn(b))
  expect(answer).toEqual({ ...refused, present: null, kept: { id } })
  expect(told).toEqual([{ kind: 'leftoverSetAside', path, kept: id }])
  expect(await keptText(files, { value: { kept: { id } } })).toBe('their words')
})

it('says in the answer where that is, when what is put back can be told of', async () => {
  const files = filesWith({
    checked: () => link(path, join(b.dir, 'twin')),
    swapped: () => writeFile(path, 'their words'),
  })
  const answer = await write(files)
  expect(answer).toMatchObject({ ...refused, present: { digest: digestOf('before') } })
  expect(await keptText(files, { value: answer })).toBe('their words')
})

it.each([
  ['a write', write],
  ['a removal', remove],
])('leaves the name to who took it before what was taken could go back: %s', async (_, change) => {
  const files = filesWith({
    checked: () => putInPlace(odds['a directory']!),
    swapped: async () => {
      await writeFile(join(b.dir, 'later'), 'later')
      await rename(join(b.dir, 'later'), path)
    },
  })
  expect(await change(files)).toEqual(unknown)
  expect(await readFile(path, 'utf8')).toBe('later')
  const [, found = ''] = (await readdir(b.dir)).sort()
  expect(found).toMatch(/^note\.md\.omne-found-/u)
  expect(await odds['a directory']!.isAt(join(b.dir, found))).toBe(true)
  expect(told).toEqual([{ kind: 'leftoverFound', path, found: join(b.dir, found) }])
})

const child = fileURLToPath(new URL('stopping-child.ts', import.meta.url))
const stops = (['write-odd', 'remove-odd'] as const).flatMap(operation =>
  (['swapped', 'returned'] as const).map(step => [operation, step] as const),
)

it.each(stops)(
  'loses nothing when %s of a directory put in place is killed once %s',
  async (operation, step) => {
    const ended = spawnSync(
      process.execPath,
      ['--conditions=source', child, operation, step, b.base, path],
      {
        encoding: 'utf8',
      },
    )
    expect(ended.signal, ended.stderr).toBe('SIGKILL')
    const files = filesWith({})
    await files.list(await at(b.dir))
    const names = await readdir(b.dir)
    expect(names.every(name => !name.startsWith('.omne-'))).toBe(true)
    const where = await Promise.all(
      names.map(name => odds['a directory']!.isAt(join(b.dir, name)).catch(() => false)),
    )
    expect(where).toContain(true)
    const now = names.includes('note.md') && (await stat(path)).isFile()
    if (now) {
      const next = { ...(await at(path)), mode: 'replace' as const, bytes: text('goes on') }
      expect(await files.write(next)).toMatchObject({ kind: 'done' })
    }
  },
)

/** Gone when this returns: one that is still dying takes a call into its pipe, and nobody then says what became of it. */
const killHelper = async () => {
  const ours = ['-P', String(process.pid), 'omne-files']
  spawnSync('/usr/bin/pkill', ['-KILL', ...ours])
  await vi.waitFor(() => expect(spawnSync('/usr/bin/pgrep', ours).status).toBe(1), 10_000)
}

it.each(['staged', 'checked', 'named'] as const)(
  'answers unavailable and changes nothing when the helper is gone once a write is %s',
  async step => {
    expect(await write(filesWith({ [step]: killHelper }))).toEqual({
      kind: 'rejected',
      requestId: 'r',
      reason: 'unavailable',
    })
    expect(await readFile(path, 'utf8')).toBe('before')
    await filesWith({}).list(await at(b.dir))
    expect(await readdir(b.dir)).toEqual(['note.md'])
  },
)

it('answers unknown when the helper is gone once the names are exchanged, and leaves it to the next', async () => {
  expect(await write(filesWith({ swapped: killHelper }))).toEqual(unknown)
  expect(await readFile(path, 'utf8')).toBe('after')
  await filesWith({}).list(await at(b.dir))
  expect(await readdir(b.dir)).toEqual(['note.md'])
  expect(await readdir(asideIn(b))).toHaveLength(1)
})

it('names what a batch put in place before its helper was gone, and nothing of the rest is changed', async () => {
  const other = join(b.dir, 'other.md')
  await writeFile(other, 'before')
  const files = filesWith({ released: killHelper })
  const entry = async (path: string) => ({
    ...(await at(path)),
    bytes: text('after'),
    expected: { digest: digestOf('before') },
  })
  const entries = [await entry(path), await entry(other)]
  const answer = await files.commitBatch({ ...common, entries })
  expect(answer).toMatchObject({ kind: 'done', value: { kind: 'unknown', published: [path] } })
  await files.list(await at(b.dir))
  expect([await readFile(path, 'utf8'), await readFile(other, 'utf8')]).toEqual(['after', 'before'])
  expect((await readdir(b.dir)).sort()).toEqual(['note.md', 'other.md'])
})

it('moves a directory over nothing, not even over an empty one made at the last moment', async () => {
  const [from, to] = [join(b.dir, 'from'), join(b.dir, 'to')]
  await mkdir(from)
  const files = filesOf(b)
  const move = async () =>
    files.move({
      ...(await at(from)),
      target: { path: to, named: (await at(b.dir)).named },
      replace: false,
    })
  lastMoment.act = () => mkdir(to)
  expect(await move()).toEqual(refused)
  expect((await readdir(b.dir)).sort()).toEqual(['from', 'note.md', 'to'])
  await rm(to, { recursive: true })
  expect(await move()).toMatchObject({ kind: 'done' })
  expect((await readdir(b.dir)).sort()).toEqual(['note.md', 'to'])
})

it('says that a file that is locked or kept from going may not be changed, and keeps nothing of it', async () => {
  const batch = async (files: Files) =>
    files.commitBatch({
      ...common,
      entries: [
        { ...(await at(path)), bytes: text('after'), expected: { digest: digestOf('before') } },
      ],
    })
  const plain = async (files: Files) =>
    files.write({ ...(await at(path)), mode: 'replace', bytes: text('after') })
  const marks = [
    [
      ['/usr/bin/chflags', 'uchg', path],
      ['/usr/bin/chflags', 'nouchg', path],
    ],
    [
      ['/bin/chmod', '+a', 'everyone deny delete', path],
      ['/bin/chmod', '-N', path],
    ],
  ] as const
  for (const [[file, ...set], [back, ...unset]] of marks) {
    execFileSync(file, set)
    for (const change of [write, remove, plain, batch])
      expect(await change(filesOf(b))).toEqual({ ...refused, reason: 'notAuthorized' })
    execFileSync(back, unset)
  }
  expect(await readFile(path, 'utf8')).toBe('before')
  expect(await readdir(b.dir)).toEqual(['note.md'])
  expect(await readdir(asideIn(b)).catch(() => [])).toEqual([])
})

it('makes a plain file, and refuses one that has to be made whole, where new files may not go', async () => {
  execFileSync('/bin/chmod', ['+a', 'everyone deny delete,file_inherit,directory_inherit', b.dir])
  const make = async (name: string, expected?: 'absent') =>
    filesOf(b).write({
      ...(await at(join(b.dir, name), b.dir)),
      mode: 'create',
      bytes: text('new'),
      ...(expected && { expected }),
    })
  try {
    for (let time = 0; time < 2; time++)
      expect(await make('whole', 'absent')).toEqual({ ...refused, reason: 'notAuthorized' })
    expect(await make('plain')).toMatchObject({ kind: 'done' })
    expect(await readdir(b.dir)).toEqual(['note.md', 'plain'])
  } finally {
    execFileSync('/bin/chmod', ['-R', '-N', b.dir])
  }
})

it('leaves on the new content the tags, the flag that hides it and the day it was made', async () => {
  const tag = 'com.apple.metadata:_kMDItemUserTags'
  execFileSync('/usr/bin/xattr', ['-w', tag, 'red', path])
  execFileSync('/usr/bin/chflags', ['hidden', path])
  const { birthtimeMs } = await stat(path)
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(await write(filesOf(b))).toMatchObject({ kind: 'done' })
  expect(execFileSync('/usr/bin/xattr', ['-p', tag, path], { encoding: 'utf8' })).toBe('red\n')
  expect(execFileSync('/bin/ls', ['-lO', path], { encoding: 'utf8' })).toMatch(/hidden/u)
  expect((await stat(path)).birthtimeMs).toBe(birthtimeMs)
})

const tellsCase = async () =>
  stat(join(b.dir, 'NOTE.md')).then(
    () => false,
    () => true,
  )

it('spells a name in another way, over nothing and over itself, and still takes no other name over', async ({
  skip,
}) => {
  skip(await tellsCase())
  const move = async (from: string, to: string, replace: boolean) =>
    filesOf(b).move({
      ...(await at(join(b.dir, from))),
      target: { path: join(b.dir, to), named: (await at(join(b.dir, to))).named },
      replace,
    })
  expect(await move('note.md', 'Note.md', false)).toMatchObject({ kind: 'done' })
  expect(await readdir(b.dir)).toEqual(['Note.md'])
  expect(await move('Note.md', 'NOTE.md', true)).toMatchObject({ kind: 'done' })
  expect(await readdir(b.dir)).toEqual(['NOTE.md'])
  await writeFile(join(b.dir, 'other'), 'other')
  expect(await move('other', 'note.md', false)).toEqual(refused)
  expect(await readdir(b.dir)).toEqual(['NOTE.md', 'other'])
})

it('takes two spellings for two files where the volume does', async ({ skip }) => {
  skip(!(await tellsCase()))
  const { named } = await at(b.dir)
  const fresh = { named, bytes: text('x'), expectedVersion: null }
  const entries = ['new', 'New', 'NOTE.md'].map(name => ({ path: join(b.dir, name), ...fresh }))
  expect(await filesOf(b).commitBatch({ ...common, entries })).toMatchObject({
    value: { kind: 'committed' },
  })
  expect((await readdir(b.dir)).sort()).toEqual(['NOTE.md', 'New', 'new', 'note.md'])
})

it('takes two spellings of one name in turn, and refuses a batch that has both', async ({
  skip,
}) => {
  skip(await tellsCase())
  const files = filesOf(b)
  const other = join(b.dir, 'NOTE.md')
  const answers = await Promise.all([write(files), replaceOn(files, other, 'before', 'other')])
  expect(answers.map(({ kind }) => kind).sort()).toEqual(['done', 'rejected'])
  expect(await readdir(b.dir)).toEqual(['note.md'])
  const now = await readFile(path, 'utf8')
  const one = { bytes: text('x'), expected: { digest: digestOf(now) } }
  const { named } = await at(b.dir)
  const fresh = { named, bytes: text('x'), expectedVersion: null }
  for (const entries of [
    [
      { ...(await at(path)), ...one },
      { ...(await at(other)), ...one },
    ],
    [
      { path: join(b.dir, 'new'), ...fresh },
      { path: join(b.dir, 'New'), ...fresh },
    ],
  ])
    expect(await files.commitBatch({ ...common, entries })).toEqual({
      ...refused,
      reason: 'invalidInput',
    })
  expect(await readdir(b.dir)).toEqual(['note.md'])
  expect(await readFile(path, 'utf8')).toBe(now)
})
