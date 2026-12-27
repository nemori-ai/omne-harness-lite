import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CheckpointId } from '@omne-harness/workspace-contract'
import { done, git, put, world, type World } from './repositories.ts'

let here: World
let copy: string
let start: CheckpointId
const SECRET = 'a-secret'
const secrets = {
  '.env': SECRET,
  '密钥.txt': SECRET,
  'a[1]*.key': SECRET,
  'secrets/one': SECRET,
  'secrets/deep/two': SECRET,
}
const paths = Object.keys(secrets) as never[]

beforeEach(async () => {
  here = await world()
  const { source, checkpoints } = here
  await git(source, 'init', '--quiet', '-b', 'main')
  await put(source, {
    '.gitignore': '.env\n密钥.txt\n*.key\nsecrets/*\n!secrets/known\n',
    'secrets/known': 'one\n',
    a: 'a\n',
  })
  await git(source, 'add', '-A')
  await git(source, 'commit', '--quiet', '-m', 'start')
  await put(source, { '.git/info/exclude': 'private\n' })
  start = done(
    await checkpoints.record({ directory: source, as: 'working-copy', line: 'source' }),
  ).checkpoint
  copy = here.copyAt('fee')
  done(await checkpoints.lay({ checkpoint: start, directory: copy, of: source }))
  await put(copy, secrets)
  done(await checkpoints.leaveOut({ directory: copy, as: 'working-copy', paths }))
})
afterEach(() => here.clear())

const recorded = async (
  as: 'working-copy' | 'plain' = 'working-copy',
  over: Readonly<{ leavesRepositoriesOut?: true }> = {},
) =>
  done(await here.checkpoints.record({ directory: copy, as, line: 'copy', beside: start, ...over }))
const changedIn = async (checkpoint: CheckpointId) =>
  done(await here.checkpoints.compare(start, checkpoint)).changes.map(
    ({ kind, path }) => `${kind} ${path}`,
  )
/** Not even as an object that no checkpoint names. */
async function isNowhere(text: string): Promise<boolean> {
  const [name] = (await readdir(join(here.base, 'kept'))).filter(each => each !== 'home')
  const store = join(here.base, 'kept', name!, 'store.git')
  const all = await git(store, 'cat-file', '--batch-all-objects', '--batch')
  return !all.includes(text)
}

describe('what was brought into a copy beside its checkpoint', () => {
  it.each([
    ['nothing is ignored any more', async () => put(copy, { '.gitignore': '' })],
    [
      'it was added by its agent',
      async () => void (await git(copy, 'add', '-f', '.env', 'secrets')),
    ],
  ])('is in no checkpoint, though %s', async (_, happens) => {
    await happens()
    await put(copy, { b: 'b\n' })
    const { checkpoint } = await recorded()
    expect((await changedIn(checkpoint)).filter(each => !each.includes('.gitignore'))).toEqual([
      'added b',
    ])
    expect(await isNowhere(SECRET)).toBe(true)
  })

  it('leaves the files that were in the checkpoint as they are: changed, and gone', async () => {
    await put(copy, { 'secrets/known': 'two\n' })
    expect(await changedIn((await recorded()).checkpoint)).toEqual(['changed secrets/known'])
    await rm(join(copy, 'secrets/known'))
    expect(await changedIn((await recorded()).checkpoint)).toEqual(['removed secrets/known'])
  })

  it('is left out of its source as well where that is asked for, whatever others had recorded there', async () => {
    const { source, checkpoints } = here
    await put(source, { '.env': SECRET, '.gitignore': '' })
    const asked = { directory: source, as: 'working-copy', line: 'source', beside: start } as const
    const plain = done(await checkpoints.record(asked)).checkpoint
    expect(await changedIn(plain)).toEqual(['added .env', 'changed .gitignore'])
    const { checkpoint } = done(await checkpoints.record({ ...asked, leftOutLike: copy }))
    expect(await changedIn(checkpoint)).toEqual(['changed .gitignore'])
  })

  it('is left out just the same when it is a great many files, and what is beside them is not', async () => {
    const many = Object.fromEntries(
      Array.from({ length: 70 }, (_, index) => [`secrets/${index}.pem`, SECRET]),
    )
    await put(copy, many)
    const all = [...paths, ...Object.keys(many)] as never[]
    const asked = { directory: copy, as: 'working-copy', paths: all } as const
    done(await here.checkpoints.leaveOut(asked))
    await put(copy, { '.gitignore': '.env\n', 'secrets/new': 'work\n' })
    const { checkpoint } = await recorded()
    expect(await changedIn(checkpoint)).toEqual(['changed .gitignore', 'added secrets/new'])
    expect(await isNowhere(SECRET)).toBe(true)
  })

  it('is forgotten with the copy', async () => {
    done(await here.checkpoints.takeDown(copy))
    await mkdir(copy, { recursive: true })
    await put(copy, { '.env': 'no secret here\n' })
    done(await here.checkpoints.leaveOut({ directory: copy, as: 'plain', paths: [] }))
    const { checkpoint } = await recorded('plain')
    expect(await changedIn(checkpoint)).toContain('added .env')
  })
})

describe('a copy whose repository cannot be asked any more', () => {
  it('is recorded by its files, and what that repository ignored is ignored still', async () => {
    await put(copy, { private: SECRET, b: 'b\n' })
    await rename(here.source, `${here.source}-away`)
    await put(copy, { c: 'c\n' })
    expect(await changedIn((await recorded('plain')).checkpoint)).toEqual(['added b', 'added c'])
    expect(await isNowhere(SECRET)).toBe(true)
  })

  it('is recorded without the repositories in it where that is asked for, and names them', async () => {
    await put(copy, { 'sub/x': 'x\n', b: 'b\n' })
    await git(join(copy, 'sub'), 'init', '--quiet')
    await git(join(copy, 'sub'), 'add', '-A')
    await git(join(copy, 'sub'), 'commit', '--quiet', '-m', 'theirs')
    await put(copy, { 'empty/y': 'y\n' })
    await git(join(copy, 'empty'), 'init', '--quiet')
    const asked = { directory: copy, as: 'plain', line: 'copy', beside: start } as const
    expect(await here.checkpoints.record(asked)).toMatchObject({ kind: 'unsupported' })
    const { checkpoint, repositoriesLeftOut } = await recorded('plain', {
      leavesRepositoriesOut: true,
    })
    expect(repositoriesLeftOut).toEqual(['empty', 'sub'])
    expect(await changedIn(checkpoint)).toEqual(['added b'])
  })

  it('goes again where the source has it in a checkpoint, and is not left out then', async () => {
    const { source, checkpoints } = here
    await put(source, { new: 'by a person\n' })
    await put(copy, { new: 'by a person\n' })
    const asked = { directory: source, as: 'working-copy', line: 'source' } as const
    const { checkpoint: unlessIn } = done(await checkpoints.record(asked))
    const leaving = { directory: copy, as: 'working-copy', unlessIn } as const
    done(await checkpoints.leaveOut({ ...leaving, paths: [...paths, 'new' as never] }))
    expect(await readdir(copy)).not.toContain('new')
    await put(copy, { new: 'by its agent\n' })
    expect(await changedIn((await recorded()).checkpoint)).toEqual(['added new'])
  })

  it('is told once it is gone, by the directory that went with it', async () => {
    const gone = async () => done(await here.checkpoints.leftOutGone(copy)).paths
    expect(await gone()).toEqual([])
    await rm(join(copy, 'secrets/deep'), { recursive: true })
    await rm(join(copy, '.env'))
    expect([...(await gone())].toSorted()).toEqual(['.env', 'secrets/deep'])
  })
})

describe('where nobody knows any more what was brought', () => {
  const list = () => join(dirname(copy), '.omne-left-out')
  const NOT_KNOWN = { kind: 'unsupported', reason: 'left-out-not-known' }

  it.each<[string, (file: string) => Promise<void>]>([
    ['the list is gone', file => rm(file)],
    ['it is empty', file => writeFile(file, '')],
    [
      'half of it is there',
      async file => writeFile(file, (await readFile(file, 'utf8')).slice(0, 30)),
    ],
    ['it is something else', file => writeFile(file, '{"ignores":null}')],
  ])('nothing of the copy is taken: %s', async (_, happens) => {
    await happens(list())
    await put(copy, { '.gitignore': '', b: 'b\n' })
    const { checkpoints, source } = here
    for (const as of ['working-copy', 'plain'] as const)
      expect(await checkpoints.record({ directory: copy, as, line: 'copy' })).toEqual(NOT_KNOWN)
    const asked = { directory: source, as: 'working-copy', line: 'source' } as const
    expect(await checkpoints.record({ ...asked, leftOutLike: copy })).toEqual(NOT_KNOWN)
    expect(await checkpoints.record(asked)).toMatchObject({ kind: 'recorded' })
    expect(await isNowhere(SECRET)).toBe(true)
    expect(await readFile(join(copy, 'b'), 'utf8')).toBe('b\n')
  })

  /** As it was kept before a copy had a room of its own. */
  async function asBefore(isRegistrationTaken: boolean) {
    const [name] = (await readdir(join(here.base, 'kept'))).filter(each => each !== 'home')
    const at = async (what: string) => {
      await mkdir(join(here.base, 'kept', name!, what), { recursive: true })
      const file = createHash('sha256').update(copy).digest('hex')
      return join(here.base, 'kept', name!, what, file)
    }
    await rename(list(), await at('left-out'))
    if (isRegistrationTaken) return
    const note = join(dirname(copy), '.omne-registration')
    const { copy: _, ...before } = JSON.parse(await readFile(note, 'utf8')) as { copy: string }
    await writeFile(await at('registrations'), JSON.stringify({ ...before, directory: copy }))
    await rm(note)
  }

  it.each([
    ['where it was kept before', false],
    ['there, and the taking over stopped on the way', true],
  ])('but the list is found %s', async (_, isRegistrationTaken) => {
    await asBefore(isRegistrationTaken)
    await put(copy, { '.gitignore': '', b: 'b\n' })
    expect(await changedIn((await recorded()).checkpoint)).toEqual([
      'changed .gitignore',
      'added b',
    ])
    expect(await isNowhere(SECRET)).toBe(true)
    expect(await readFile(list(), 'utf8')).toContain('.env')
    done(await here.checkpoints.takeDown(copy))
    expect((await git(here.source, 'worktree', 'list')).split('\n')).toHaveLength(1)
  })

  it('and one laid out before is still registered while others of its repository go', async () => {
    await asBefore(false)
    const other = here.copyAt('coupon')
    const { checkpoints, source } = here
    done(await checkpoints.lay({ checkpoint: start, directory: other, of: source }))
    done(await checkpoints.takeDown(other))
    expect(await git(copy, 'rev-parse', '--is-inside-work-tree')).toBe('true')
    done(await checkpoints.takeDown(copy))
    expect((await git(source, 'worktree', 'list')).split('\n')).toHaveLength(1)
  })
})
