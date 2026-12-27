import {
  chmod,
  link,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import type { StatFsOptions } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChangeHelper } from '../../src/macos-files/change-helper.ts'
import type { SwapStep } from '../../src/content-swap/file-swap.ts'
import { sideNames } from '../../src/content-swap/side-names.ts'
import { createHostFiles, type HostFileDiagnostic } from '../../src/host-files.ts'
import { createHostFilesEngine } from '../../src/host-files.ts'
import {
  asideIn,
  at,
  beforeCheck,
  bench,
  by,
  clear,
  common,
  digestOf,
  filesOf,
  holdsDirectories,
  keptText,
  otherTenant,
  removeOn,
  replaceOn,
  sideNamesIn,
  text,
  type Bench,
  type Files,
} from './changing.ts'

const native = vi.hoisted(() => ({
  fileSystem: undefined as bigint | undefined,
  writes: undefined as string | undefined,
}))

vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    statfs: async (path: string, options: StatFsOptions & { bigint: true }) => {
      const found = await actual.statfs(path, options)
      return native.fileSystem === undefined ? found : { ...found, type: native.fileSystem }
    },
    open: async (...args: Parameters<typeof actual.open>) => {
      const file = await actual.open(...args)
      if (native.writes !== undefined && String(args[0]).includes(native.writes))
        file.write = (async () => {
          throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
        }) as typeof file.write
      return file
    },
  }
})

/** What the helper answers of a volume, and only that, is put in its place. */
vi.mock('../../src/macos-files/change-helper.ts', async original => {
  const actual = await original<typeof import('../../src/macos-files/change-helper.ts')>()
  const otherVolume = (helper: ChangeHelper): ChangeHelper => ({
    ...helper,
    call: async (...fields) =>
      native.fileSystem !== undefined && fields[0]?.startsWith('way')
        ? 'none'
        : helper.call(...fields),
  })
  return {
    ...actual,
    startChangeHelper: async (...given: Parameters<typeof actual.startChangeHelper>) => {
      const helper = await actual.startChangeHelper(...given)
      return helper && otherVolume(helper)
    },
    askOnce: (...[ask, ...rest]: Parameters<typeof actual.askOnce>) =>
      actual.askOnce(helper => ask(otherVolume(helper)), ...rest),
  }
})

let b: Bench
let path: string

beforeEach(async ({ skip }) => {
  skip(!holdsDirectories)
  b = await bench()
  path = join(b.dir, 'note.md')
  await writeFile(path, 'before')
})

afterEach(async () => {
  native.fileSystem = undefined
  native.writes = undefined
  await clear(b)
})

const content = (file = path) => readFile(file, 'utf8')
const conflict = (present: unknown) => ({
  kind: 'rejected',
  requestId: 'r',
  reason: 'conflict',
  present,
})
const refused = (reason: string) => ({ kind: 'rejected', requestId: 'r', reason })

const sides = (file: string) => {
  const { held, staged } = sideNames(basename(file))
  return { held: join(dirname(file), held), staged: join(dirname(file), staged) }
}

/** Runs `act` once, when a change has got as far as `step`. */
function once(step: SwapStep, act: () => Promise<unknown>) {
  let isDue = true
  return async (done: SwapStep) => {
    if (done !== step || !isDue) return
    isDue = false
    await act()
  }
}

it('replaces a file whose content is the expected one, and leaves no name of its own', async () => {
  await chmod(path, 0o640)
  const answer = await replaceOn(filesOf(b), path, 'before', 'after')
  expect(answer).toMatchObject({ kind: 'done', value: { writeEffect: 'replaced' } })
  expect(answer).not.toHaveProperty('value.kept')
  expect(await content()).toBe('after')
  expect((await stat(path)).mode & 0o777).toBe(0o640)
  expect(await sideNamesIn(b.dir)).toEqual([])
})

it('answers a conflict with what is there now and changes nothing', async () => {
  await chmod(path, 0o755)
  const before = await stat(path)
  expect(await replaceOn(filesOf(b), path, 'something else', 'after')).toEqual(
    conflict({ digest: digestOf('before'), executable: true }),
  )
  expect(await removeOn(filesOf(b), path, 'something else')).toEqual(
    conflict({ digest: digestOf('before'), executable: true }),
  )
  expect(await stat(path)).toMatchObject({ ino: before.ino, mtimeMs: before.mtimeMs })
  expect(await content()).toBe('before')
  expect(await sideNamesIn(b.dir)).toEqual([])
})

it('answers a conflict with the content when another file has taken the name since it was named', async () => {
  const request = await at(path)
  await writeFile(join(b.dir, 'other'), 'theirs')
  await rename(join(b.dir, 'other'), path)
  const answer = await filesOf(b).write({
    ...request,
    mode: 'replace',
    bytes: text('after'),
    expected: { digest: digestOf('before') },
  })
  expect(answer).toEqual(conflict({ digest: digestOf('theirs'), executable: false }))
  expect(await content()).toBe('theirs')
})

it('checks the executable bit when it is asked to, and sets it when it is told to', async () => {
  const files = filesOf(b)
  const change = async (expected: object, executable?: boolean) =>
    files.write({
      ...(await at(path)),
      mode: 'replace',
      bytes: text('before'),
      expected: { digest: digestOf('before'), ...expected },
      ...(executable === undefined ? {} : { executable }),
    })
  await chmod(path, 0o644)
  expect(await change({ executable: true })).toEqual(
    conflict({ digest: digestOf('before'), executable: false }),
  )
  expect(await change({ executable: false }, true)).toMatchObject({ kind: 'done' })
  expect((await stat(path)).mode & 0o777).toBe(0o755)
  expect(await change({}, false)).toMatchObject({ kind: 'done' })
  expect((await stat(path)).mode & 0o777).toBe(0o644)
})

it('creates a file where none is expected, whole, and answers a conflict where one is', async () => {
  const files = filesOf(b)
  const create = async (name: string, executable?: boolean) =>
    files.write({
      ...(await at(join(b.dir, name), b.dir)),
      mode: 'create',
      bytes: text('new'),
      expected: 'absent',
      ...(executable === undefined ? {} : { executable }),
    })
  expect(await create('note.md')).toEqual(
    conflict({ digest: digestOf('before'), executable: false }),
  )
  expect(await create('run.sh', true)).toMatchObject({
    kind: 'done',
    value: { writeEffect: 'created' },
  })
  expect(await content(join(b.dir, 'run.sh'))).toBe('new')
  expect((await stat(join(b.dir, 'run.sh'))).mode & 0o100).toBe(0o100)
  expect((await stat(join(b.dir, 'run.sh'))).nlink).toBe(1)
  expect(await readdir(b.dir)).toEqual(['note.md', 'run.sh'])
})

it('answers a conflict where a link or a directory stands and no file is expected', async () => {
  await symlink(path, join(b.dir, 'soft'))
  await mkdir(join(b.dir, 'inner'))
  for (const name of ['soft', 'inner']) {
    const request = await at(join(b.dir, name), b.dir)
    expect(
      await filesOf(b).write({
        ...request,
        mode: 'create',
        bytes: text('new'),
        expected: 'absent',
      }),
    ).toEqual(refused('conflict'))
  }
  expect(await sideNamesIn(b.dir)).toEqual([])
})

it('refuses conditions that do not go together before anything is touched', async () => {
  const files = filesOf(b)
  const digest = digestOf('before')
  const bytes = text('after')
  const own = await at(path)
  const parent = await at(join(b.dir, 'new'), b.dir)
  for (const answer of [
    files.write({ ...own, mode: 'replace', bytes, expected: 'absent' }),
    files.write({ ...own, mode: 'replace', bytes, expected: { digest }, expectedVersion: 'v' }),
    files.write({ ...parent, mode: 'create', bytes, expected: { digest } }),
    files.remove({ ...own, recursive: true, expected: { digest } }),
    files.remove({ ...own, recursive: false, expected: { digest }, expectedVersion: 'v' }),
  ])
    expect(await answer).toEqual(refused('invalidInput'))
  expect(await readdir(b.dir)).toEqual(['note.md'])
  expect(await content()).toBe('before')
})

it('never turns a link into a file nor parts a file from its second name', async () => {
  const files = filesOf(b)
  const soft = join(b.dir, 'soft')
  await symlink(path, soft)
  expect(await replaceOn(files, soft, 'before', 'after')).toEqual(refused('unsupported'))
  await link(path, join(b.dir, 'twin'))
  const plain = async () =>
    files.write({ ...(await at(path)), mode: 'replace', bytes: text('after') })
  expect(await replaceOn(files, path, 'before', 'after')).toEqual(refused('unsupported'))
  expect(await plain()).toEqual(refused('unsupported'))
  expect(await removeOn(files, path, 'before')).toEqual(refused('unsupported'))
  expect(await replaceOn(filesOf(b, { rooted: true }), path, 'before', 'after')).toEqual(
    refused('notAuthorized'),
  )
  expect(await content(join(b.dir, 'twin'))).toBe('before')
  expect((await stat(path)).nlink).toBe(2)
})

it('removes a file whose content is the expected one', async () => {
  const answer = await removeOn(filesOf(b), path, 'before')
  expect(answer).toMatchObject({ kind: 'done' })
  expect(answer).not.toHaveProperty('value.kept')
  expect(await readdir(b.dir)).toEqual([])
})

/** Writes into the file without a sign of it: the same length, the same times. */
async function unseenWrite(to: string) {
  const { atime, mtime } = await stat(path)
  await writeFile(path, to)
  await utimes(path, atime, mtime)
}

it('sets aside what another program wrote after the check, and says where', async () => {
  const files = filesOf(b, { onStep: once('checked', () => unseenWrite('theirs')) })
  const answer = await replaceOn(files, path, 'before', 'after')
  expect(answer.kind).toBe('done')
  expect(await content()).toBe('after')
  expect(await keptText(files, answer)).toBe('theirs')
  expect(await sideNamesIn(b.dir)).toEqual([])

  const removing = filesOf(b, { onStep: once('checked', () => writeFile(path, 'late')) })
  const removed = await removeOn(removing, path, 'after')
  expect(await keptText(files, removed)).toBe('late')
  expect(await readdir(b.dir)).toEqual([])
})

it('sets aside the whole of a write that was under way when the file was replaced', async () => {
  const files = filesOf(b, {
    onStep: once('checked', async () => {
      const { open } = await import('node:fs/promises')
      const file = await open(path, 'w')
      setTimeout(() => void file.writeFile('their whole text').then(() => file.close()), 10)
    }),
  })
  const answer = await replaceOn(files, path, 'before', 'after')
  expect(await keptText(files, answer)).toBe('their whole text')
})

it('sets aside what is still being written while it is set aside, once and whole', async () => {
  const files = filesOf(b, {
    onStep: async step => {
      if (step === 'checked') await writeFile(path, 'part 1, ')
      if (step === 'kept') await writeFile(sides(path).held, 'part 1, part 2')
    },
  })
  const answer = await replaceOn(files, path, 'before', 'after')
  expect(await keptText(files, answer)).toBe('part 1, part 2')
  expect(await readdir(asideIn(b))).toHaveLength(1)
  expect(await sideNamesIn(b.dir)).toEqual([])
})

it('does not say that all is set aside of a file that is written to without end', async () => {
  let writes = 0
  const files = filesOf(b, {
    onStep: async step => {
      if (step === 'checked' || step === 'kept')
        await writeFile(step === 'kept' ? sides(path).held : path, `write ${writes++}`)
    },
  })
  const answer = await replaceOn(files, path, 'before', 'after')
  const [id] = await readdir(asideIn(b))
  expect(answer).toEqual({ kind: 'unknown', requestId: 'r', kept: { id } })
  expect(await content()).toBe('after')
  expect(await content(sides(path).held)).toBe(`write ${writes - 1}`)
})

it('gives the new content the permissions the file was given meanwhile', async () => {
  await chmod(path, 0o644)
  const files = filesOf(b, { onStep: once('checked', () => chmod(path, 0o755)) })
  const answer = await files.write({
    ...(await at(path)),
    mode: 'replace',
    bytes: text('after'),
    expected: { digest: digestOf('before'), executable: false },
  })
  expect(answer).toMatchObject({ kind: 'done' })
  expect(answer).not.toHaveProperty('value.kept')
  expect((await stat(path)).mode & 0o777).toBe(0o755)
})

it.each([
  [0o644, 0o755, false],
  [0o755, 0o644, true],
  [0o644, 0o755, undefined],
  [0o644, 0o640, true],
])(
  'keeps whether the file may be run as it was given at that instant: %o, then %o, asked for %s',
  async (was, given, executable) => {
    await chmod(path, was)
    const files = filesOf(b, { onStep: once('checked', () => chmod(path, given)) })
    const answer = await files.write({
      ...(await at(path)),
      mode: 'replace',
      bytes: text('after'),
      expected: { digest: digestOf('before'), executable: was === 0o755 },
      ...(executable !== undefined && { executable }),
    })
    expect(answer).toMatchObject({ kind: 'done' })
    expect((await stat(path)).mode & 0o777).toBe(given === 0o640 ? 0o750 : given)
  },
)

it('never puts in place what a change elsewhere has under the name, nor takes it away', async () => {
  const { staged } = sides(path)
  const takeOver = once('checked', async () => {
    await rm(staged)
    await writeFile(staged, 'half of ')
  })
  const files = filesOf(b, { onStep: takeOver })
  expect(await replaceOn(files, path, 'before', 'after')).toEqual(refused('busy'))
  expect(await content()).toBe('before')
  expect(await content(staged)).toBe('half of ')
})

it('would lose it and say nothing if it went by the time and size of the file', async () => {
  const files = filesOf(b)
  const request = await at(path)
  const versionNow = async () => {
    const looked = await files.stat(request)
    return looked.kind === 'done' ? looked.value.version : undefined
  }
  const { mtime } = await stat(path)
  await utimes(path, mtime, mtime)
  const expectedVersion = (await versionNow()) ?? ''
  await unseenWrite('theirs')
  expect(await versionNow()).toBe(expectedVersion)
  const write = { ...request, mode: 'replace' as const, bytes: text('after') }
  expect(await files.write({ ...write, expected: { digest: digestOf('before') } })).toEqual(
    conflict({ digest: digestOf('theirs'), executable: false }),
  )
  expect(await files.write({ ...write, expectedVersion })).toMatchObject({ kind: 'done' })
  expect(await content()).toBe('after')
})

it('sees another file take the name before the swap', async () => {
  const other = join(b.dir, 'other')
  await writeFile(other, 'theirs')
  const files = filesOf(b, { onStep: once(beforeCheck, () => rename(other, path)) })
  expect(await replaceOn(files, path, 'before', 'after')).toEqual(
    conflict({ digest: digestOf('theirs'), executable: false }),
  )
  expect(await content()).toBe('theirs')
  expect(await sideNamesIn(b.dir)).toEqual([])
})

it('answers a conflict with nothing there when the file went away', async () => {
  const files = filesOf(b, { onStep: once(beforeCheck, () => rm(path)) })
  expect(await replaceOn(files, path, 'before', 'after')).toEqual(conflict(null))
  expect(await readdir(b.dir)).toEqual([])
})

it('keeps the file whole when the disk is full, with and without a condition', async () => {
  native.writes = '.omne-new-'
  const files = filesOf(b)
  expect(await replaceOn(files, path, 'before', 'after')).toEqual(refused('capacity'))
  expect(await files.write({ ...(await at(path)), mode: 'replace', bytes: text('after') })).toEqual(
    refused('capacity'),
  )
  expect(await content()).toBe('before')
  expect(await readdir(b.dir)).toEqual(['note.md'])
})

it('answers unknown, and loses nothing, when what was found cannot be set aside', async () => {
  const files = filesOf(b, {
    onStep: once('checked', async () => {
      await writeFile(path, 'theirs')
      native.writes = '.part-'
    }),
  })
  expect(await replaceOn(files, path, 'before', 'after')).toEqual({
    kind: 'unknown',
    requestId: 'r',
  })
  expect(await content()).toBe('after')
  native.writes = undefined
  const listed = await filesOf(b).list(await at(b.dir))
  expect(listed.kind === 'done' && listed.value.entries.map(entry => entry.name)).toEqual([
    'note.md',
  ])
  const [id] = await readdir(asideIn(b))
  expect(await keptText(files, { value: { kept: { id } } })).toBe('theirs')
})

it('stops new changes at the bound of what is set aside, and goes on when it has been cleared', async () => {
  let time = 1_000
  const options = {
    now: () => time,
    limits: { overwrittenRetainedBytes: 12, overwrittenKeepMs: 100 },
  }
  const crossed = filesOf(b, {
    ...options,
    onStep: once('checked', () => writeFile(path, 'their long text')),
  })
  const answer = await replaceOn(crossed, path, 'before', 'after')
  expect(answer.kind).toBe('done')
  const files = filesOf(b, options)
  expect(await replaceOn(files, path, 'after', 'more')).toEqual({
    ...refused('capacity'),
    full: 'setAside',
    freesAtMs: 1_100,
  })
  expect(await content()).toBe('after')
  expect(await keptText(files, answer)).toBe('their long text')
  time += 100
  expect(await replaceOn(files, path, 'after', 'more')).toMatchObject({ kind: 'done' })
  expect(await readdir(asideIn(b))).toEqual([])
})

it('counts what is set aside for each tenant alone, and shows it to that one only', async () => {
  const limits = { overwrittenRetainedBytes: 12 }
  const mine = filesOf(b, {
    limits,
    onStep: once('checked', () => writeFile(path, 'their long text')),
  })
  const answer = await replaceOn(mine, path, 'before', 'after')
  expect(await replaceOn(mine, path, 'after', 'more')).toMatchObject({ full: 'setAside' })
  const others = filesOf(b, { limits, whose: otherTenant })
  expect(await replaceOn(others, path, 'after', 'more')).toMatchObject({ kind: 'done' })
  await expect(keptText(others, answer)).rejects.toThrow('rejected')
  expect(await keptText(mine, answer)).toBe('their long text')
})

it('refuses to change a file larger than one that could be set aside, and says how large one may be', async () => {
  const files = filesOf(b, { limits: { overwrittenRetainedBytes: 12 } })
  const large = { ...refused('capacity'), full: 'tooLargeToSetAside', mostBytes: 6 }
  await writeFile(path, 'before!')
  expect(await replaceOn(files, path, 'before!', 'after')).toEqual(large)
  expect(await removeOn(files, path, 'before!')).toEqual(large)
  const { named } = await at(path)
  const entries = [{ path, named, bytes: text('x'), expected: { digest: digestOf('before!') } }]
  expect(await files.commitBatch({ ...common, entries })).toEqual(large)
  expect(await content()).toBe('before!')
  expect(await sideNamesIn(b.dir)).toEqual([])
  await writeFile(path, 'before')
  expect(await replaceOn(files, path, 'before', 'after')).toMatchObject({ kind: 'done' })
})

it('reads what was set aside by its id, a part at a time, only where the scope may read', async () => {
  const files = filesOf(b, {
    rooted: true,
    onStep: once('checked', () => writeFile(path, 'theirs')),
  })
  const answer = await replaceOn(files, path, 'before', 'after')
  if (answer.kind !== 'done' || answer.value.kept === undefined) throw new Error('nothing kept')
  const { kept } = answer.value
  expect(await files.readKept({ ...common, kept, offsetBytes: 1, limitBytes: 3 })).toMatchObject({
    kind: 'done',
    value: { path, digest: digestOf('theirs'), sizeBytes: 6, bytes: text('hei'), eof: false },
  })
  expect(await files.readKept({ ...common, kept: { id: '../work' } })).toEqual(refused('notFound'))
  const elsewhere = await bench()
  try {
    const other = filesOf({ ...elsewhere, state: b.state }, { rooted: true })
    expect(await other.readKept({ ...common, kept })).toEqual(refused('notAuthorized'))
  } finally {
    await clear(elsewhere)
  }
})

it('lists what was set aside of a file or below a directory since a moment, only where the scope may read', async () => {
  let now = 1_000
  const other = join(b.dir, 'other.md')
  await writeFile(other, 'before')
  const crossed = async (at: string) => {
    now += 100
    const step = once('checked', () => writeFile(at, `theirs in ${at.slice(b.dir.length)}`))
    const files = filesOf(b, { rooted: true, now: () => now, onStep: step })
    const answer = await replaceOn(files, at, 'before', 'after')
    return (answer as { value: { kept: { id: string } } }).value.kept.id
  }
  const [first, second] = [await crossed(path), await crossed(other)]
  const files = filesOf(b, { rooted: true, now: () => now })
  const listed = async (at: string, sinceMs: number, on = files) => {
    const answer = await on.listKept({ ...common, path: at, sinceMs })
    return answer.kind === 'done' ? answer.value.kept.map(({ id }) => id) : answer
  }
  expect(await listed(b.dir, 0)).toEqual([first, second])
  expect(await listed(b.dir, 1_101)).toEqual([second])
  expect(await listed(path, 0)).toEqual([first])
  expect(await files.listKept({ ...common, path, sinceMs: 0 })).toMatchObject({
    value: { kept: [{ path, keptAtMs: 1_100, digest: digestOf('theirs in /note.md') }] },
  })
  expect(await listed(b.state, 0)).toEqual(refused('notAuthorized'))
  const whole = filesOf(b, { rooted: false, now: () => now + 100_000_000_000 })
  expect(await listed(b.dir, 0, whole)).toEqual([])
})

it('does not give out by its number what was set aside in a directory left out of the reads', async () => {
  const files = filesOf(b, { onStep: once('checked', () => writeFile(path, 'theirs')) })
  const answer = await replaceOn(files, path, 'before', 'after')
  expect(await keptText(files, answer)).toBe('theirs')
  const { kept } = (answer as { value: { kept: { id: string } } }).value
  const without = (root: string) =>
    createHostFilesEngine({
      scope: { except: { read: [{ root, below: 'all' }] } },
      stateDirectory: b.state,
    }).facilityFor('a', common.access.tenant)
  expect(await without(b.dir).readKept({ ...common, kept })).toEqual(refused('notAuthorized'))
  expect(await without(b.state).readKept({ ...common, kept })).toMatchObject({ kind: 'done' })
})

it('says what it can do here, and refuses where it cannot instead of going by time and size', async () => {
  const told = async (files: ReturnType<typeof filesOf>) => {
    const answer = await files.stat({ ...(await at(path)), contentChecked: true })
    return answer.kind === 'done' ? answer.value.contentChecked : undefined
  }
  expect(await told(filesOf(b))).toEqual({ kind: 'offered', by })
  expect(await told(createHostFiles())).toEqual({ kind: 'absent', why: 'nowhereToKeep' })
  expect(await replaceOn(createHostFiles(), path, 'before', 'after')).toEqual(
    refused('unsupported'),
  )
  native.fileSystem = 0x4d44n
  expect(await told(filesOf(b))).toEqual({ kind: 'absent', why: 'fileSystem' })
  expect(await replaceOn(filesOf(b), path, 'before', 'after')).toEqual(refused('unsupported'))
  expect(await removeOn(filesOf(b), path, 'before')).toEqual(refused('unsupported'))
  expect(await content()).toBe('before')
  expect(
    await filesOf(b).write({ ...(await at(path)), mode: 'replace', bytes: text('plain') }),
  ).toMatchObject({ kind: 'done' })
})

it('lets a file be read below a root while it is being changed', async () => {
  const reader = filesOf(b, { rooted: true })
  const request = await at(path)
  let reading: ReturnType<typeof reader.read> | undefined
  const writer = filesOf(b, {
    rooted: true,
    onStep: once(beforeCheck, async () => {
      reading = reader.read(request)
      await new Promise(resolve => setTimeout(resolve, 30))
    }),
  })
  expect(await replaceOn(writer, path, 'before', 'after')).toMatchObject({ kind: 'done' })
  const read = await reading
  // The file it was named by has been replaced, or was opened before: never a refusal for a second name.
  expect(read).toMatchObject(
    read?.kind === 'done' ? { value: { bytes: text('before') } } : { reason: 'conflict' },
  )
})

it('takes the changes of one name in turn, and gives up on a turn that does not come', async () => {
  const order: string[] = []
  const first = filesOf(b, {
    onStep: once(beforeCheck, async () => {
      order.push('first in')
      await new Promise(resolve => setTimeout(resolve, 100))
      order.push('first out')
    }),
  })
  const request = {
    ...(await at(path)),
    mode: 'replace' as const,
    bytes: text('second'),
    expected: { digest: digestOf('before') },
  }
  const changing = replaceOn(first, path, 'before', 'first')
  while (order.length === 0) await new Promise(resolve => setTimeout(resolve, 1))
  expect(await filesOf(b, { limits: { writeWaitMs: 20 } }).write(request)).toEqual(
    refused('unavailable'),
  )
  const waited = filesOf(b).write(request)
  expect(await changing).toMatchObject({ kind: 'done' })
  expect(await waited).toEqual(conflict({ digest: digestOf('first'), executable: false }))
  expect(order).toEqual(['first in', 'first out'])
})

type Change = (files: Files, other: string) => Promise<unknown>
const everyOtherChange: readonly (readonly [string, Change])[] = [
  [
    'replace',
    async files => files.write({ ...(await at(path)), mode: 'replace', bytes: text('x') }),
  ],
  [
    'create',
    async files => files.write({ ...(await at(path, b.dir)), mode: 'create', bytes: text('x') }),
  ],
  ['remove', async files => files.remove({ ...(await at(path)), recursive: false })],
  [
    'move',
    async (files, other) =>
      files.move({
        ...(await at(path)),
        target: { path: other, named: (await at(other, b.dir)).named },
        replace: false,
      }),
  ],
  [
    'copy over it',
    async (files, other) => {
      await writeFile(other, 'other')
      const target = { path, named: (await at(path)).named }
      return files.copy({ ...(await at(other)), target, replace: true })
    },
  ],
  [
    'batch',
    async files => {
      const { named } = await at(path)
      const looked = await files.stat(await at(path))
      const expectedVersion = looked.kind === 'done' ? looked.value.version : ''
      return files.commitBatch({
        ...common,
        entries: [{ path, named, bytes: text('x'), expectedVersion }],
      })
    },
  ],
]

it.each(everyOtherChange)(
  'lets no %s of its own in between the check and the swap',
  async (_, change) => {
    let isDone = false
    let other: Promise<unknown> | undefined
    const files = filesOf(b, {
      onStep: once('checked', async () => {
        other = change(filesOf(b), join(b.dir, 'other')).finally(() => (isDone = true))
        await new Promise(resolve => setTimeout(resolve, 60))
        expect(isDone).toBe(false)
        expect(await content()).toBe('before')
      }),
    })
    const answer = await replaceOn(files, path, 'before', 'after')
    expect(answer).toMatchObject({ kind: 'done' })
    expect(answer).not.toHaveProperty('value.kept')
    await other
    expect(isDone).toBe(true)
    expect(await sideNamesIn(b.dir)).toEqual([])
  },
)

it.each([
  ['a short name', 'note.md'],
  ['a name as long as a name may be', `${'文'.repeat(84)}.md`],
])('clears what a stopped change left beside %s before it reads or lists', async (_, name) => {
  const file = join(b.dir, name)
  await writeFile(file, 'now')
  const sides = sideNames(name)
  const files = filesOf(b, { rooted: true })

  await link(file, join(b.dir, sides.held))
  expect(await files.read(await at(file))).toMatchObject({ kind: 'done' })
  expect(await sideNamesIn(b.dir)).toEqual([])

  await writeFile(join(b.dir, sides.held), 'what was there')
  await writeFile(join(b.dir, sides.staged), 'now')
  const listed = await files.list(await at(b.dir))
  expect(JSON.stringify(listed)).not.toContain('.omne-')
  const kept = await readdir(asideIn(b))
  expect(kept).toHaveLength(1)
  const read = await files.readKept({ ...common, kept: { id: kept[0] ?? '' } })
  expect(read).toMatchObject({ value: { path: file, bytes: text('what was there') } })
})

it('tells of what a stopped change had left as that, and not as written by another', async () => {
  const told: HostFileDiagnostic[] = []
  const files = filesOf(b, { diagnose: each => void told.push(each) })
  await writeFile(sides(path).held, 'long before')
  const answer = await replaceOn(files, path, 'before', 'after')
  expect(answer).not.toHaveProperty('value.kept')
  expect(await keptText(files, answer, 'leftover')).toBe('long before')
  await writeFile(sides(path).held, 'also before')
  await files.list(await at(b.dir))
  const ids = await readdir(asideIn(b))
  expect(told).toEqual(ids.sort().map(kept => ({ kind: 'leftoverSetAside', path, kept })))
  expect(ids).toHaveLength(2)

  await writeFile(sides(path).staged, 'a part of what never got there')
  const next = await replaceOn(files, path, 'after', 'more')
  expect(next).toMatchObject({ kind: 'done' })
  expect(next).not.toHaveProperty('value.leftover')
  expect(told).toHaveLength(2)
  expect(await readdir(asideIn(b))).toHaveLength(2)

  for (const expected of [undefined, { digest: digestOf('again') }]) {
    await writeFile(path, 'again')
    await writeFile(sides(path).held, 'before that')
    const remove = { ...(await at(path)), recursive: false, ...(expected && { expected }) }
    const removed = await files.remove(remove)
    expect(removed).not.toHaveProperty('value.kept')
    expect(await keptText(files, removed, 'leftover')).toBe('before that')
  }
})

it('tells what another wrote apart from what a stopped change had left', async () => {
  const files = filesOf(b, { onStep: once('checked', () => writeFile(path, 'theirs')) })
  await writeFile(sides(path).held, 'long before')
  const answer = await replaceOn(files, path, 'before', 'after')
  expect(await keptText(files, answer)).toBe('theirs')
  expect(await keptText(files, answer, 'leftover')).toBe('long before')
})

it('says of a copy refused for want of room that it is not the disk that is full', async () => {
  const from = join(b.dir, 'from')
  await writeFile(from, 'from')
  await writeFile(sides(path).held, 'left')
  const full = filesOf(b, { limits: { overwrittenRetainedBytes: 1 } })
  await writeFile(sides(from).held, 'fills the room')
  await full.read(await at(from))
  const target = { path, named: (await at(path)).named }
  expect(await full.copy({ ...(await at(from)), target, replace: true })).toMatchObject({
    ...refused('capacity'),
    full: 'setAside',
  })
  expect(await content()).toBe('before')
})

it('goes on writing a file beside which a change was stopped, with no place to set things aside', async () => {
  const files = createHostFiles()
  const write = async () =>
    files.write({ ...(await at(path)), mode: 'replace', bytes: text('after') })
  await writeFile(sides(path).staged, 'never in place')
  expect(await write()).toMatchObject({ kind: 'done' })
  expect(await sideNamesIn(b.dir)).toEqual([])
  await writeFile(sides(path).held, 'theirs')
  expect(await write()).toEqual(refused('unavailable'))
  expect(await content(sides(path).held)).toBe('theirs')
})

it('sets aside what stopped changes left in a directory before the whole of it is removed', async () => {
  const [inner, deep] = [join(b.dir, 'inner'), join(b.dir, 'inner', 'deep')]
  await mkdir(deep, { recursive: true })
  await writeFile(join(deep, 'n'), 'now')
  await writeFile(sides(join(deep, 'n')).held, 'theirs')
  const full = filesOf(b, { limits: { overwrittenRetainedBytes: 1 } })
  await writeFile(sides(path).held, 'fills the room')
  await full.list(await at(b.dir))
  const remove = async (files: Files) => files.remove({ ...(await at(inner)), recursive: true })
  expect(await remove(full)).toEqual(refused('unavailable'))
  expect(await readdir(deep)).toHaveLength(2)
  expect(await remove(filesOf(b))).toMatchObject({ kind: 'done' })
  expect(await readdir(b.dir)).toEqual(['note.md'])
  expect(await readdir(asideIn(b))).toHaveLength(2)
})

it('copies over no link and no file with a second name, and leaves nothing beside a copy', async () => {
  const other = join(b.dir, 'other')
  const [soft, twin, fresh] = ['soft', 'twin', 'fresh'].map(name => join(b.dir, name))
  if (soft === undefined || twin === undefined || fresh === undefined) throw new Error('names')
  await writeFile(other, 'other')
  await symlink(path, soft)
  await link(path, twin)
  const files = filesOf(b)
  const copy = async (to: string, objectAt = to) =>
    files.copy({
      ...(await at(other)),
      target: { path: to, named: (await at(to, objectAt)).named },
      replace: objectAt === to,
    })
  expect(await copy(soft)).toEqual(refused('unsupported'))
  expect(await copy(twin)).toEqual(refused('unsupported'))
  expect(await content()).toBe('before')
  expect(await copy(fresh, b.dir)).toMatchObject({ kind: 'done' })
  expect(await content(fresh)).toBe('other')
  expect(await readdir(b.dir)).toEqual(['fresh', 'note.md', 'other', 'soft', 'twin'])
})

it('keeps what a stopped removal left, though its name is gone and too long to be told', async () => {
  const name = `${'文'.repeat(84)}.md`
  const side = sideNames(name).held
  await writeFile(join(b.dir, side), 'removed')
  await filesOf(b).list(await at(b.dir))
  expect(await readdir(b.dir)).toEqual(['note.md'])
  expect(await readdir(asideIn(b))).toHaveLength(1)
})

it('leaves alone what only looks like a name of its own', async () => {
  const strange = '.omne-held-0123456789abcdef-note.md'
  await writeFile(join(b.dir, strange), 'mine')
  await filesOf(b).list(await at(b.dir))
  expect(await content(join(b.dir, strange))).toBe('mine')
})
