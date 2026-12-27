import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  ContentsWrite,
  ContentVersion,
  RelativePath,
  Seen,
  WorkspaceContents,
} from '@omne-harness/workspace-contract'
import { beforeEach, describe, expect, it } from 'vitest'
import { TENANT } from './tenant.ts'
import { createHostContents } from '../../../src/rows/workspace/contents.ts'

const sha = (value: string): ContentVersion =>
  `sha256:${createHash('sha256').update(value).digest('hex')}`
const text = (value: string) => new TextEncoder().encode(value)
const put = (value: string, over: ContentVersion | 'absent'): ContentsWrite => ({
  kind: 'put',
  bytes: text(value),
  over,
})
const written = (version: ContentVersion | null) => ({
  kind: 'written',
  version,
  overwritten: null,
  leftover: null,
})

function shop() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'contents-writes-')))
  const root = join(base, 'shop')
  mkdirSync(join(root, 'src'), { recursive: true })
  mkdirSync(join(base, 'state'))
  writeFileSync(join(root, 'src/cart.ts'), 'one\n')
  const { dev, ino } = statSync(root, { bigint: true })
  const place = { tenant: TENANT, root, rootIdentity: `${dev}:${ino}` }
  const at = (path: string) => ({ ...place, path: path as RelativePath })
  const setAside = { stateDirectory: join(base, 'state'), retainedBytes: 1_000, keepMs: 60_000 }
  const worker = (kept: Partial<typeof setAside> | null = {}): WorkspaceContents =>
    createHostContents({
      now: () => Date.now(),
      ...(kept !== null && { setAside: () => ({ ...setAside, ...kept }) }),
    })
  const there = (path: string) => readFileSync(join(root, path), 'utf8')
  const names = (path = '.') => readdirSync(join(root, path)).sort()
  const directorySeen = (path: string): Seen => ({
    kind: 'directory',
    modifiedMs: Number(statSync(join(root, path), { bigint: true }).mtimeMs),
  })
  return { base, root, place, at, worker, contents: worker(), there, names, directorySeen }
}

let s: ReturnType<typeof shop>
beforeEach(({ skip }) => {
  skip(process.platform === 'win32')
  s = shop()
})
const write = (path: string, asked: ContentsWrite, contents = s.contents) =>
  contents.write(s.at(path), asked)
const cartSeen = (): Seen => ({ kind: 'file', version: sha('one\n') })
const conflict = (path: string, present: ContentVersion | null) => ({
  kind: 'conflict',
  path,
  present,
  overwritten: null,
})
const refused = (reason: string) => ({ kind: 'refused', reason })

describe('a content', () => {
  it('goes over the one it was made from, and answers its version', async () => {
    expect(await write('src/cart.ts', put('two\n', sha('one\n')))).toEqual(written(sha('two\n')))
    expect([s.there('src/cart.ts'), s.names('src')]).toEqual(['two\n', ['cart.ts']])
  })

  it('makes a file a program, or no program, only where it is as it was seen', async () => {
    const isProgram = (path: string) => (statSync(join(s.root, path)).mode & 0o100) !== 0
    const as = (value: string, over: ContentVersion | 'absent', was: boolean, becomes: boolean) =>
      ({ ...put(value, over), program: { was, becomes } }) as ContentsWrite
    const one = sha('one\n')
    expect(await write('src/cart.ts', as('one\n', one, true, true))).toEqual(
      conflict('src/cart.ts', one),
    )
    expect(await write('src/cart.ts', as('one\n', one, false, true))).toEqual(written(one))
    expect(isProgram('src/cart.ts')).toBe(true)
    expect(await write('src/cart.ts', put('two\n', one))).toEqual(written(sha('two\n')))
    expect(isProgram('src/cart.ts')).toBe(true)
    expect(await write('src/cart.ts', as('two\n', sha('two\n'), true, false))).toMatchObject({
      kind: 'written',
    })
    expect(isProgram('src/cart.ts')).toBe(false)
    expect(await write('src/run.sh', as('run\n', 'absent', false, true))).toMatchObject({
      kind: 'written',
    })
    expect(isProgram('src/run.sh')).toBe(true)
  })

  it('goes over nothing else, and says what is there now', async () => {
    expect(await write('src/cart.ts', put('two\n', sha('zero\n')))).toEqual(
      conflict('src/cart.ts', sha('one\n')),
    )
    expect(await write('src/gone.ts', put('two\n', sha('one\n')))).toEqual(
      conflict('src/gone.ts', null),
    )
    expect([s.there('src/cart.ts'), s.names('src')]).toEqual(['one\n', ['cart.ts']])
  })

  it('goes where nothing is, and only into a directory that is there', async () => {
    expect(await write('src/new.ts', put('new\n', 'absent'))).toEqual(written(sha('new\n')))
    expect(await write('src/cart.ts', put('new\n', 'absent'))).toEqual(
      conflict('src/cart.ts', sha('one\n')),
    )
    expect(await write('src', put('new\n', 'absent'))).toEqual(conflict('src', null))
    expect(await write('nowhere/new.ts', put('new\n', 'absent'))).toEqual({ kind: 'absent' })
    expect(await write('src/cart.ts/new.ts', put('new\n', 'absent'))).toEqual(
      refused('not-a-directory'),
    )
    expect([s.there('src/new.ts'), s.there('src/cart.ts')]).toEqual(['new\n', 'one\n'])
  })

  it('goes through no link and parts no file from its second name', async () => {
    symlinkSync(s.base, join(s.root, 'out'))
    symlinkSync('cart.ts', join(s.root, 'src/link.ts'))
    writeFileSync(join(s.root, 'twice.ts'), 'one\n')
    linkSync(join(s.root, 'twice.ts'), join(s.base, 'elsewhere.ts'))
    expect(await write('out/new.ts', put('two\n', 'absent'))).toEqual(refused('through-link'))
    expect(await write('src/link.ts', put('two\n', sha('one\n')))).toEqual(refused('is-link'))
    expect(await write('twice.ts', put('two\n', sha('one\n')))).toEqual(refused('shared'))
    expect(readFileSync(join(s.base, 'elsewhere.ts'), 'utf8')).toBe('one\n')
    expect(readdirSync(s.base).sort()).toEqual(['elsewhere.ts', 'shop', 'state'])
  })

  it('is not written where the directory lets nothing in, nor into another directory of that name', async ({
    skip,
  }) => {
    skip(process.getuid?.() === 0, 'root may write anywhere')
    chmodSync(join(s.root, 'src'), 0o500)
    expect(await write('src/cart.ts', put('two\n', sha('one\n')))).toEqual(refused('no-access'))
    chmodSync(join(s.root, 'src'), 0o700)
    renameSync(s.root, `${s.root}-before`)
    mkdirSync(join(s.root, 'src'), { recursive: true })
    writeFileSync(join(s.root, 'src/cart.ts'), 'one\n')
    expect(await write('src/cart.ts', put('two\n', sha('one\n')))).toEqual({ kind: 'replaced' })
    expect(s.there('src/cart.ts')).toBe('one\n')
  })

  it('is not written over another where what is written meanwhile has nowhere to go', async () => {
    const contents = s.worker(null)
    expect(await write('src/cart.ts', put('two\n', sha('one\n')), contents)).toEqual(
      refused('cannot-check-content'),
    )
    expect(await contents.look(s.at('src/cart.ts'))).toMatchObject({
      value: { saving: { kind: 'absent', why: 'nowhere-to-keep' } },
    })
    expect(s.there('src/cart.ts')).toBe('one\n')
  })
})

/** Leaves beside the file what a change leaves that was stopped after the swap: the next one puts it aside. */
function stoppedAfterSwap(content: string) {
  const tag = createHash('sha256').update('cart.ts').digest('hex').slice(0, 16)
  writeFileSync(join(s.root, 'src', `.omne-held-${tag}-cart.ts`), content)
}
const asideIn = () => {
  const all = join(s.base, 'state', 'overwritten')
  return readdirSync(all).flatMap(share => readdirSync(join(all, share)))
}

describe('what was put aside', () => {
  it('by one worker is read by another, a part at a time, with the path it was written to', async () => {
    stoppedAfterSwap('theirs\n')
    const answer = await write('src/cart.ts', put('two\n', sha('one\n')))
    const [id = ''] = asideIn()
    expect(answer).toEqual({ ...written(sha('two\n')), leftover: id })
    expect(await s.worker().readOverwritten(s.place, id, { from: 2, bytes: 3 })).toEqual({
      kind: 'read',
      value: {
        version: sha('theirs\n'),
        bytes: 7,
        from: 2,
        part: text('eir'),
        path: 'src/cart.ts',
        atMs: expect.any(Number) as number,
      },
    })
  })

  it('is not told of to another instance, nor is a name that is none', async () => {
    stoppedAfterSwap('theirs\n')
    await s.contents.read(s.at('src/cart.ts'), { from: 0, bytes: 1 })
    const [id = ''] = asideIn()
    const other = shop()
    const all = { from: 0, bytes: 10 }
    expect(await s.worker().readOverwritten(other.place, id, all)).toEqual({ kind: 'absent' })
    for (const none of ['../state', '', `1-${'0'.repeat(36)}`])
      expect(await s.contents.readOverwritten(s.place, none, all)).toEqual({ kind: 'absent' })
  })

  it('has a bound of its own, told apart from a full disk', async () => {
    stoppedAfterSwap('theirs\n')
    await s.contents.read(s.at('src/cart.ts'), { from: 0, bytes: 1 })
    const contents = s.worker({ retainedBytes: 8 })
    stoppedAfterSwap('and theirs\n')
    await s.contents.read(s.at('src/cart.ts'), { from: 0, bytes: 1 })
    expect(await write('src/cart.ts', put('two\n', sha('one\n')), contents)).toEqual({
      kind: 'full',
      room: { what: 'overwritten', freesAtMs: expect.any(Number) },
    })
    expect(s.there('src/cart.ts')).toBe('one\n')
    writeFileSync(join(s.root, 'src/cart.ts'), 'larger\n')
    expect(await write('src/cart.ts', put('two\n', sha('larger\n')), contents)).toEqual({
      kind: 'full',
      room: { what: 'too-large-to-keep', mostBytes: 4 },
    })
  })

  it('is where the host keeps it, and nothing is changed while that is not known', async () => {
    const contents = createHostContents({ now: () => Date.now(), setAside: () => undefined })
    const away = { kind: 'unavailable', diagnostic: 'execution-host' }
    expect(await write('src/cart.ts', put('two\n', sha('one\n')), contents)).toEqual(away)
    expect(await contents.look(s.at('src/cart.ts'))).toEqual(away)
    expect(await contents.readOverwritten(s.place, 'any', { from: 0, bytes: 1 })).toEqual(away)
    expect(await contents.read(s.at('src/cart.ts'), { from: 0, bytes: 9 })).toMatchObject({
      kind: 'read',
    })
    expect(s.there('src/cart.ts')).toBe('one\n')
  })
})

describe('a directory', () => {
  it('is made in one that is there, and not where something is', async () => {
    expect(await write('docs', { kind: 'make-directory' })).toEqual(written(null))
    expect(await write('docs', { kind: 'make-directory' })).toEqual(conflict('docs', null))
    expect(await write('src/cart.ts', { kind: 'make-directory' })).toEqual(
      conflict('src/cart.ts', sha('one\n')),
    )
    expect(await write('a/b', { kind: 'make-directory' })).toEqual({ kind: 'absent' })
    expect(s.names()).toEqual(['docs', 'src'])
  })
})

describe('moving', () => {
  it('takes a file or a directory to a name that is free', async () => {
    const moved = { kind: 'move', to: 'basket.ts' as RelativePath, seen: cartSeen() } as const
    expect(await write('src/cart.ts', moved)).toEqual(written(null))
    expect([s.there('basket.ts'), s.names('src')]).toEqual(['one\n', []])
    const seen = s.directorySeen('src')
    expect(await write('src', { kind: 'move', to: 'lib' as RelativePath, seen })).toEqual(
      written(null),
    )
    expect(s.names()).toEqual(['basket.ts', 'lib'])
  })

  it('covers nothing, and goes nowhere when it is not what was seen', async () => {
    writeFileSync(join(s.root, 'taken.ts'), 'taken\n')
    mkdirSync(join(s.root, 'empty'))
    const to = (path: string, seen = cartSeen()) =>
      write('src/cart.ts', { kind: 'move', to: path as RelativePath, seen })
    expect(await to('taken.ts')).toEqual(conflict('taken.ts', sha('taken\n')))
    expect(await to('empty')).toEqual(conflict('empty', null))
    expect(await to('nowhere/cart.ts')).toEqual({ kind: 'absent' })
    expect(await to('free.ts', { kind: 'file', version: sha('zero\n') })).toEqual(
      conflict('src/cart.ts', sha('one\n')),
    )
    expect(await to('free.ts', s.directorySeen('src'))).toEqual(
      conflict('src/cart.ts', sha('one\n')),
    )
    const seen = s.directorySeen('src')
    expect(await write('src', { kind: 'move', to: 'src/in' as RelativePath, seen })).toEqual(
      refused('bad-request'),
    )
    expect(await write('src', { kind: 'move', to: 'empty' as RelativePath, seen })).toEqual(
      conflict('empty', null),
    )
    writeFileSync(join(s.root, 'src/later.ts'), 'later\n')
    const stale = { kind: 'directory', modifiedMs: 1 } as const
    expect(await write('src', { kind: 'move', to: 'lib' as RelativePath, seen: stale })).toEqual(
      conflict('src', null),
    )
    expect(s.names()).toEqual(['empty', 'src', 'taken.ts'])
    expect(s.names('src')).toEqual(['cart.ts', 'later.ts'])
  })
})

describe('removing', () => {
  it('takes away the file or the directory that was seen', async () => {
    expect(await write('src/cart.ts', { kind: 'remove', seen: cartSeen() })).toEqual(written(null))
    writeFileSync(join(s.root, 'src/b.ts'), 'b')
    expect(await write('src', { kind: 'remove', seen: s.directorySeen('src') })).toEqual(
      written(null),
    )
    expect(s.names()).toEqual([])
  })

  it('takes away nothing that was not seen', async () => {
    const stale = { kind: 'file', version: sha('zero\n') } as const
    expect(await write('src/cart.ts', { kind: 'remove', seen: stale })).toEqual(
      conflict('src/cart.ts', sha('one\n')),
    )
    expect(await write('src', { kind: 'remove', seen: cartSeen() })).toEqual(refused('not-a-file'))
    const before = { kind: 'directory', modifiedMs: 1 } as const
    expect(await write('src', { kind: 'remove', seen: before })).toEqual(conflict('src', null))
    symlinkSync('src', join(s.root, 'link'))
    expect(await write('link', { kind: 'remove', seen: cartSeen() })).toEqual(refused('is-link'))
    expect(existsSync(join(s.root, 'src/cart.ts'))).toBe(true)
  })
})

it('says of a file and of a directory whether it can be written here, and of a link nothing', async ({
  skip,
}) => {
  const savingOf = async (path: string) => {
    const looked = await s.contents.look(s.at(path))
    if (looked.kind !== 'read') throw new Error(JSON.stringify(looked))
    return looked.value.saving
  }
  const absent = (why: string) => ({ kind: 'absent', why })
  expect(await savingOf('src/cart.ts')).toEqual({ kind: 'offered' })
  expect(await savingOf('src')).toEqual({ kind: 'offered' })
  writeFileSync(join(s.root, 'big.txt'), new Uint8Array(4 * 1024 * 1024 + 1))
  expect(await savingOf('big.txt')).toEqual(absent('too-large'))
  linkSync(join(s.root, 'src/cart.ts'), join(s.base, 'other.ts'))
  expect(await savingOf('src/cart.ts')).toEqual(absent('shared'))
  symlinkSync('src', join(s.root, 'link'))
  expect(await savingOf('link')).toBe(null)
  skip(process.getuid?.() === 0, 'root may write anywhere')
  writeFileSync(join(s.root, 'src/b.ts'), 'b')
  chmodSync(join(s.root, 'src'), 0o500)
  expect([await savingOf('src/b.ts'), await savingOf('src')]).toEqual(
    Array(2).fill(absent('no-access')),
  )
  chmodSync(join(s.root, 'src'), 0o700)
})
