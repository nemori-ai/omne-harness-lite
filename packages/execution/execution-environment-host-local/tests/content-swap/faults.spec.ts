import { existsSync } from 'node:fs'
import { mkdir, open, readdir, readFile, rm, writeFile, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  asideIn,
  at,
  bench,
  by,
  clear,
  common,
  digestOf,
  filesOf,
  holdsDirectories,
  removeOn,
  replaceOn,
  sideNamesIn,
  text,
  type Bench,
  type Files,
} from './changing.ts'
import type { HostFileDiagnostic } from '../../src/host-files.ts'
import { sideNames } from '../../src/content-swap/side-names.ts'
import { failWith } from './held-faults.ts'

const faults = vi.hoisted(() => ({
  before: undefined as
    | ((operation: string, names: readonly string[]) => Promise<unknown>)
    | undefined,
  after: undefined as
    | ((operation: string, names: readonly string[]) => Promise<unknown>)
    | undefined,
}))

vi.mock('../../src/linux-files/held-directory.ts', async original => {
  const { withFaults } = await import('./held-faults.ts')
  return withFaults(
    await original<typeof import('../../src/linux-files/held-directory.ts')>(),
    faults,
  )
})

vi.mock('../../src/macos-files/held-directory.ts', async original => {
  const { withFaults } = await import('./held-faults.ts')
  return withFaults(
    await original<typeof import('../../src/macos-files/held-directory.ts')>(),
    faults,
  )
})

let b: Bench
let path: string

beforeEach(async ({ skip }) => {
  skip(!holdsDirectories)
  b = await bench()
  path = join(b.dir, 'note.md')
  await writeFile(path, 'before')
})
afterEach(() => {
  faults.before = faults.after = undefined
  return clear(b)
})

const unknown = { kind: 'unknown', requestId: 'r' }
const other = () => join(b.dir, 'other')
const fresh = async () => ({ ...(await at(other(), b.dir)), bytes: text('after') })
const toOther = async () => ({ path: other(), named: (await at(b.dir)).named })

type Change = (files: Files) => Promise<unknown>
const changes: Readonly<Record<string, Change>> = {
  'a write on the content': files => replaceOn(files, path, 'before', 'after'),
  'a plain write': async files =>
    files.write({ ...(await at(path)), mode: 'replace', bytes: text('after') }),
  'a new file': async files => files.write({ ...(await fresh()), mode: 'create' }),
  'a removal on the content': files => removeOn(files, path, 'before'),
  'a removal': async files => files.remove({ ...(await at(path)), recursive: false }),
  'a move': async files =>
    files.move({ ...(await at(path)), target: await toOther(), replace: false }),
  'a copy': async files =>
    files.copy({ ...(await at(path)), target: await toOther(), replace: false }),
}

it.each(Object.entries(changes))(
  'does not say of %s that it is done when it may not last',
  async (_, change) => {
    faults.before = async operation => {
      if (operation === 'sync') throw failWith('EIO')
    }
    expect(await change(filesOf(b))).toEqual(unknown)
  },
)

it('does not count an entry of a batch whose name may not last as put in place', async () => {
  faults.before = async operation => {
    if (operation === 'sync') throw failWith('EIO')
  }
  const { named } = await at(path)
  const entries = [{ path, named, bytes: text('after'), expected: { digest: digestOf('before') } }]
  expect(await filesOf(b).commitBatch({ ...common, entries })).toMatchObject({
    value: { kind: 'unknown', reason: 'effectUnknown', published: [] },
  })
})

it.each(['a write on the content', 'a plain write'])(
  'answers unknown to %s that was done and not told, and does not do it again',
  async name => {
    let done = 0
    faults.after = async operation => {
      if (operation !== 'moveOver' && operation !== 'exchange') return
      done++
      throw failWith('EIO')
    }
    expect(await changes[name]?.(filesOf(b))).toEqual(unknown)
    expect(done).toBe(1)
    expect(await readFile(path, 'utf8')).toBe('after')
    faults.after = undefined
    await filesOf(b).list(await at(b.dir))
    expect(await sideNamesIn(b.dir)).toEqual([])
  },
)

it('answers unknown, not unavailable, once part of a directory has been removed', async () => {
  const inner = join(b.dir, 'inner')
  await mkdir(join(inner, 'deep'), { recursive: true })
  await writeFile(join(inner, 'deep', 'one'), '1')
  await writeFile(join(inner, 'two'), '2')
  faults.before = async (operation, [name]) => {
    if (operation === 'remove' && name === 'two') throw failWith('ECANCELED')
  }
  const removal = { ...(await at(inner)), recursive: true }
  expect(await filesOf(b).remove(removal)).toEqual(unknown)
  expect(await readdir(inner)).toEqual(['two'])
})

const held = () => join(b.dir, sideNames('note.md').held)

/** The texts set aside, by the names they are kept under. */
async function keptTexts(): Promise<Record<string, string>> {
  if (!existsSync(asideIn(b))) return {}
  const ids = (await readdir(asideIn(b))).sort()
  const texts = ids.map(async id => {
    const read = await filesOf(b).readKept({ ...common, kept: { id } })
    return [id, read.kind === 'done' ? new TextDecoder().decode(read.value.bytes) : read.kind]
  })
  return Object.fromEntries(await Promise.all(texts)) as Record<string, string>
}

const onHeld = (operation: string, after: () => Promise<void>) => {
  faults.after = async (does, [name]) => {
    if (does === operation && name?.startsWith('.omne-held-')) await after()
  }
}

it('keeps what was set aside of a file whose name was taken away and nobody said so', async () => {
  const told: HostFileDiagnostic[] = []
  await writeFile(held(), 'theirs')
  onHeld('remove', async () => {
    throw failWith('EIO')
  })
  await replaceOn(filesOf(b, { diagnose: each => void told.push(each) }), path, 'before', 'after')
  expect(existsSync(held())).toBe(false)
  const kept = await keptTexts()
  expect(Object.values(kept)).toEqual(['theirs'])
  expect(told).toEqual(Object.keys(kept).map(id => ({ kind: 'leftoverSetAside', path, kept: id })))
})

it('sets nothing aside twice of a file whose name could not be taken away', async () => {
  await writeFile(held(), 'theirs')
  faults.before = async (does, [name]) => {
    if (does === 'remove' && name?.startsWith('.omne-held-')) throw failWith('EACCES')
  }
  await replaceOn(filesOf(b), path, 'before', 'after')
  expect([await readFile(held(), 'utf8'), await keptTexts()]).toEqual(['theirs', {}])
})

it.each(['remove', 'sync'])(
  'says where what another wrote is when the change is not known to have come to its end: %s',
  async operation => {
    const told: HostFileDiagnostic[] = []
    let isChecked = false
    const files = filesOf(b, {
      diagnose: each => void told.push(each),
      onStep: async step => {
        if (step !== 'checked') return
        isChecked = true
        await writeFile(path, 'theirs')
      },
    })
    faults.after = async does => {
      if (isChecked && does === operation) throw failWith('EIO')
    }
    const answer = await replaceOn(files, path, 'before', 'after')
    const [id] = Object.keys(await keptTexts())
    expect(Object.values(await keptTexts())).toEqual(['theirs'])
    expect(answer).toEqual({ ...unknown, kept: { id } })
    expect(told).toEqual([{ kind: 'leftoverSetAside', path, kept: id }])
  },
)

it('says so of an entry of a batch too', async () => {
  let isChecked = false
  const files = filesOf(b, {
    onStep: async step => {
      if (step !== 'checked') return
      isChecked = true
      await writeFile(path, 'theirs')
    },
  })
  faults.after = async does => {
    if (isChecked && does === 'remove') throw failWith('EIO')
  }
  const { named } = await at(path)
  const entries = [{ path, named, bytes: text('after'), expected: { digest: digestOf('before') } }]
  const answer = await files.commitBatch({ ...common, entries })
  const [id] = Object.keys(await keptTexts())
  expect(answer).toMatchObject({
    value: { kind: 'unknown', reason: 'effectUnknown', kept: [{ path, kept: { id } }] },
  })
})

it('leaves the name of a file that is written to without end, and does not say that it was cleared', async () => {
  await writeFile(held(), 'theirs')
  let writes = 0
  const writing = setInterval(() => void writeFile(held(), 'theirs '.repeat(++writes)), 5)
  try {
    expect(await replaceOn(filesOf(b), path, 'before', 'after')).toEqual(unknown)
  } finally {
    clearInterval(writing)
  }
  expect(await readFile(path, 'utf8')).toBe('before')
  expect(existsSync(held())).toBe(true)
  expect(await keptTexts()).toEqual({})
}, 20_000)

it.each(['EMFILE', 'ENFILE'])(
  'does not take a file for one that cannot be set aside when opening it fails with %s',
  async code => {
    await writeFile(held(), 'theirs')
    faults.before = async (does, [name]) => {
      if (does === 'open' && name?.startsWith('.omne-held-')) throw failWith(code)
    }
    expect(await replaceOn(filesOf(b), path, 'before', 'after')).toMatchObject({
      reason: 'unavailable',
    })
    expect(await readFile(path, 'utf8')).toBe('before')
    expect(await readFile(held(), 'utf8')).toBe('theirs')
    faults.before = undefined
    const next = await replaceOn(filesOf(b), path, 'before', 'after')
    expect(next).toMatchObject({ kind: 'done' })
    expect(Object.values(await keptTexts())).toEqual(['theirs'])
  },
)

it('leaves both names of a change whose old content cannot be opened for want of descriptors', async ({
  skip,
}) => {
  skip(by !== 'exchange')
  let isExchanged = false
  faults.after = async does => void (isExchanged ||= does === 'exchange')
  faults.before = async (does, [name]) => {
    if (isExchanged && does === 'open' && name?.startsWith('.omne-held-')) throw failWith('EMFILE')
  }
  expect(await replaceOn(filesOf(b), path, 'before', 'after')).toEqual(unknown)
  expect(await readFile(path, 'utf8')).toBe('after')
  expect(await readFile(held(), 'utf8')).toBe('before')
  expect(await readdir(b.dir)).toHaveLength(2)
})

it('puts a file that the disk cannot read beside its name, so that the name can be changed again', async () => {
  await writeFile(held(), 'unreadable')
  let isMoved = false
  faults.before = async (does, [name]) => {
    if (!isMoved && does === 'open' && name?.startsWith('.omne-held-')) throw failWith('EIO')
    isMoved ||= does === 'moveToFree'
  }
  const told: HostFileDiagnostic[] = []
  const files = filesOf(b, { diagnose: each => void told.push(each) })
  expect(await replaceOn(files, path, 'before', 'after')).toMatchObject({ kind: 'done' })
  const [found = ''] = (await readdir(b.dir)).filter(name => name.includes('.omne-found-'))
  expect(await readFile(join(b.dir, found), 'utf8')).toBe('unreadable')
  expect(told).toEqual([{ kind: 'leftoverFound', path, found: join(b.dir, found) }])
})

it('gives a file that the disk cannot read its name again only where it stood there and all of the name is known', async () => {
  await rm(path)
  const long = sideNames(`${'文'.repeat(84)}.md`)
  for (const name of [sideNames('note.md').held, sideNames('new.md').staged, long.held])
    await writeFile(join(b.dir, name), name)
  faults.before = async (does, [name]) => {
    if (does === 'open' && name?.startsWith('.omne-')) throw failWith('EIO')
  }
  const told: HostFileDiagnostic[] = []
  await filesOf(b, { diagnose: each => void told.push(each) }).list(await at(b.dir))
  expect(await readFile(path, 'utf8')).toBe(sideNames('note.md').held)
  const found = (await readdir(b.dir)).filter(name => name !== 'note.md')
  expect(await Promise.all(found.map(name => readFile(join(b.dir, name), 'utf8')))).toEqual(
    expect.arrayContaining([sideNames('new.md').staged, long.held]),
  )
  expect(found).toHaveLength(2)
  expect(found.every(name => name.includes('.omne-found-'))).toBe(true)
  expect(told.map(({ kind }) => kind)).toEqual(['leftoverFound', 'leftoverFound'])
})

it('refuses a change beside a file that can be neither read nor put elsewhere', async () => {
  await writeFile(held(), 'unreadable')
  faults.before = async (does, [name]) => {
    if (does === 'open' && name?.startsWith('.omne-held-')) throw failWith('EIO')
    if (does === 'moveToFree') throw failWith('EIO')
  }
  expect(await replaceOn(filesOf(b), path, 'before', 'after')).toMatchObject({
    reason: 'unavailable',
  })
  expect(await readFile(held(), 'utf8')).toBe('unreadable')
})

it('puts one that is opened and then not read beside its name too', async () => {
  await writeFile(held(), 'unreadable')
  const some = await open(held(), 'r')
  const { ino } = await some.stat()
  const handles = Object.getPrototypeOf(some) as FileHandle
  await some.close()
  const readable = handles.read
  const read = vi.spyOn(handles, 'read').mockImplementation(async function (
    this: FileHandle,
    ...given
  ) {
    if ((await this.stat()).ino === ino) throw failWith('EIO')
    return Reflect.apply(readable, this, given) as never
  })
  try {
    expect(await replaceOn(filesOf(b), path, 'before', 'after')).toMatchObject({ kind: 'done' })
  } finally {
    read.mockRestore()
  }
  const [found = ''] = (await readdir(b.dir)).filter(name => name.includes('.omne-found-'))
  expect(await readFile(join(b.dir, found), 'utf8')).toBe('unreadable')
})
