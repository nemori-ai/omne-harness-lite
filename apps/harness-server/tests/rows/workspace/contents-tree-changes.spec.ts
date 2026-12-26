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
} from '@omne-harness/workspace-contract'
import { beforeEach, describe, expect, it } from 'vitest'
import { TENANT } from './tenant.ts'
import { createHostContents } from '../../../src/rows/workspace/contents.ts'

const sha = (value: string): ContentVersion =>
  `sha256:${createHash('sha256').update(value).digest('hex')}`

/** What stands in the shop: whatever a change can come upon at its place. */
function shop() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'contents-tree-')))
  const root = join(base, 'shop')
  mkdirSync(join(root, 'src'), { recursive: true })
  mkdirSync(join(root, 'docs'))
  mkdirSync(join(base, 'state'))
  writeFileSync(join(root, 'src/cart.ts'), 'one\n')
  writeFileSync(join(root, 'taken.ts'), 'taken\n')
  writeFileSync(join(root, 'twice.ts'), 'twice\n')
  linkSync(join(root, 'twice.ts'), join(base, 'other-name.ts'))
  symlinkSync('src', join(root, 'link'))
  const { dev, ino } = statSync(root, { bigint: true })
  const place = { tenant: TENANT, root, rootIdentity: `${dev}:${ino}` }
  const contents = createHostContents({
    now: () => Date.now(),
    setAside: () => ({
      stateDirectory: join(base, 'state'),
      retainedBytes: 1_000_000,
      keepMs: 60_000,
    }),
  })
  const at = (path: string) => ({ ...place, path: path as RelativePath })
  return { base, root, contents, at }
}

let s: ReturnType<typeof shop>
beforeEach(({ skip }) => {
  skip(process.platform === 'win32')
  s = shop()
})

/** All there is, so that a change that was not made is known to have left everything as it was. */
const everything = (): readonly string[] =>
  readdirSync(s.root, { recursive: true, encoding: 'utf8' })
    .filter(path => !path.startsWith('link/'))
    .sort()

/** As the tree of a person has it: a directory by what the list says of it, a file by its content. */
async function seenAt(path: string): Promise<Seen> {
  const above = path.split('/').slice(0, -1).join('/') || '.'
  const listed = await s.contents.list(s.at(above), { limit: 100 })
  const entry =
    listed.kind === 'read'
      ? listed.value.entries.find(({ name }) => name === path.split('/').at(-1))
      : undefined
  return entry?.kind === 'directory'
    ? { kind: 'directory', modifiedMs: entry.modifiedMs }
    : { kind: 'file', version: sha(readFileSync(join(s.root, path), 'utf8')) }
}

const STALE_FILE: Seen = { kind: 'file', version: sha('zero\n') }
const STALE_DIRECTORY: Seen = { kind: 'directory', modifiedMs: 1 }
const DONE = { kind: 'written', version: null, overwritten: null, leftover: null }
const conflict = (path: string, present: string | null = null) => ({
  kind: 'conflict',
  path,
  present,
  overwritten: null,
})
const refused = (reason: string) => ({ kind: 'refused', reason })
const ABSENT = { kind: 'absent' }

type Row = readonly [there: string, path: string, seen: Seen | 'as listed', answer: unknown]

describe('a new directory', () => {
  it.each([
    ['nothing', 'src/new', DONE],
    ['a file', 'taken.ts', conflict('taken.ts', sha('taken\n'))],
    ['a directory', 'docs', conflict('docs')],
    ['a link', 'link', conflict('link')],
    ['no directory above', 'nowhere/new', ABSENT],
    ['a file above', 'taken.ts/new', refused('not-a-directory')],
    ['a link above', 'link/new', refused('through-link')],
  ])('where there is %s', async (_, path, answer) => {
    const before = everything()
    expect(await s.contents.write(s.at(path), { kind: 'make-directory' })).toEqual(answer)
    expect(everything()).toEqual(answer === DONE ? [...before, path].sort() : before)
  })
})

const SOURCES: readonly Row[] = [
  ['nothing', 'gone.ts', STALE_FILE, conflict('gone.ts')],
  ['nothing where a directory was', 'gone', STALE_DIRECTORY, conflict('gone')],
  ['the file as it was seen', 'src/cart.ts', 'as listed', DONE],
  ['a file changed since', 'src/cart.ts', STALE_FILE, conflict('src/cart.ts', sha('one\n'))],
  ['the directory as it was seen', 'src', 'as listed', DONE],
  ['a directory changed since', 'src', STALE_DIRECTORY, conflict('src')],
  [
    'a file where a directory was',
    'taken.ts',
    STALE_DIRECTORY,
    conflict('taken.ts', sha('taken\n')),
  ],
  ['a link', 'link', STALE_FILE, refused('is-link')],
  ['a file with another name elsewhere', 'twice.ts', 'as listed', refused('shared')],
  ['a link above', 'link/cart.ts', 'as listed', refused('through-link')],
]

describe.each([
  [
    'moving',
    (seen: Seen): ContentsWrite => ({ kind: 'move', to: 'docs/to' as RelativePath, seen }),
  ],
  ['removing', (seen: Seen): ContentsWrite => ({ kind: 'remove', seen })],
] as const)('%s', (_, asked) => {
  it.each(SOURCES)('%s', async (_there, path, seen, answer) => {
    const given = seen === 'as listed' ? await seenAt(path) : seen
    const before = everything()
    expect(await s.contents.write(s.at(path), asked(given))).toEqual(answer)
    if (answer !== DONE) expect(everything()).toEqual(before)
    else expect(existsSync(join(s.root, path))).toBe(false)
  })

  it('in a directory that lets nothing be changed, or once another stands at the root', async ({
    skip,
  }) => {
    skip(process.getuid?.() === 0, 'root may write anywhere')
    const seen = await seenAt('src/cart.ts')
    chmodSync(join(s.root, 'src'), 0o500)
    expect(await s.contents.write(s.at('src/cart.ts'), asked(seen))).toEqual(refused('no-access'))
    chmodSync(join(s.root, 'src'), 0o700)
    renameSync(s.root, `${s.root}-before`)
    mkdirSync(join(s.root, 'src'), { recursive: true })
    writeFileSync(join(s.root, 'src/cart.ts'), 'one\n')
    expect(await s.contents.write(s.at('src/cart.ts'), asked(seen))).toEqual({ kind: 'replaced' })
    expect(everything()).toEqual(['src', 'src/cart.ts'])
  })
})

it('a directory that was seen to be there takes along all that is in it, and is removed with all of it', async () => {
  mkdirSync(join(s.root, 'src/deep/er'), { recursive: true })
  writeFileSync(join(s.root, 'src/deep/er/a.ts'), 'a')
  symlinkSync('../cart.ts', join(s.root, 'src/deep/l'))
  const move = { kind: 'move', to: 'docs/lib' as RelativePath, seen: await seenAt('src') } as const
  expect(await s.contents.write(s.at('src'), move)).toEqual(DONE)
  expect(readdirSync(join(s.root, 'docs/lib'), { recursive: true }).sort()).toEqual([
    'cart.ts',
    'deep',
    'deep/er',
    'deep/er/a.ts',
    'deep/l',
  ])
  const remove = { kind: 'remove', seen: await seenAt('docs/lib') } as const
  expect(await s.contents.write(s.at('docs/lib'), remove)).toEqual(DONE)
  expect(readdirSync(join(s.root, 'docs'))).toEqual([])
})

describe('moving to where there is', () => {
  it.each([
    ['nothing', 'src/basket.ts', DONE],
    ['a file', 'taken.ts', conflict('taken.ts', sha('taken\n'))],
    ['an empty directory', 'docs', conflict('docs')],
    ['a link', 'link', conflict('link')],
    ['itself', 'src/cart.ts', refused('bad-request')],
    ['no directory above', 'nowhere/cart.ts', ABSENT],
    ['a file above', 'taken.ts/cart.ts', refused('not-a-directory')],
    ['a link above', 'link/basket.ts', refused('through-link')],
  ])('%s', async (_, to, answer) => {
    const before = everything()
    const move = {
      kind: 'move',
      to: to as RelativePath,
      seen: await seenAt('src/cart.ts'),
    } as const
    expect(await s.contents.write(s.at('src/cart.ts'), move)).toEqual(answer)
    if (answer !== DONE) expect(everything()).toEqual(before)
    expect(readFileSync(join(s.root, answer === DONE ? to : 'src/cart.ts'), 'utf8')).toBe('one\n')
  })

  it('itself in other letters gives it that name, also where the two are one to the disk', async () => {
    for (const [from, to] of [
      ['src/cart.ts', 'src/Cart.ts'],
      ['src', 'Src'],
    ] as const) {
      const move = { kind: 'move', to: to as RelativePath, seen: await seenAt(from) } as const
      expect(await s.contents.write(s.at(from), move)).toEqual(DONE)
      expect(everything()).toContain(to)
      expect(everything()).not.toContain(from)
    }
  })

  it('itself, in whatever letters, puts no directory into itself', async () => {
    const before = everything()
    for (const to of ['src/in', 'SRC/in'] as const) {
      const move = { kind: 'move', to: to as RelativePath, seen: await seenAt('src') } as const
      expect(await s.contents.write(s.at('src'), move)).not.toEqual(DONE)
    }
    expect(everything()).toEqual(before)
  })
})
