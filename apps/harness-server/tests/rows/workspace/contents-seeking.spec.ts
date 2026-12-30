import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { FileMark, RelativePath } from '@omne-harness/workspace-contract'
import { afterEach, expect, it } from 'vitest'
import { createHostContents } from '../../../src/rows/workspace/contents.ts'
import { SEEK_MS } from '../../../src/rows/workspace/contents-seeking.ts'
import { TENANT } from './tenant.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function shop(files: readonly string[], now: () => number = () => 0) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'seeking-')))
  roots.push(root)
  const on = (path: string) => join(root, path)
  const put = (path: string, words = path) => {
    mkdirSync(dirname(on(path)), { recursive: true })
    writeFileSync(on(path), words)
  }
  for (const path of files) put(path)
  const { dev, ino } = statSync(root, { bigint: true })
  const at = (path: string) => ({
    tenant: TENANT,
    root,
    rootIdentity: `${dev}:${ino}`,
    path: path as RelativePath,
  })
  const contents = createHostContents({ now })
  const look = async (path: string) => {
    const looked = await contents.look(at(path))
    if (looked.kind !== 'read') throw new Error(looked.kind)
    return looked.value
  }
  const seek = async (path: string, mark: FileMark | undefined) => {
    const sought = await contents.seek(at(path), mark!)
    if (sought.kind !== 'read') throw new Error(sought.kind)
    return sought.value
  }
  const move = (from: string, to: string) => {
    mkdirSync(dirname(on(to)), { recursive: true })
    renameSync(on(from), on(to))
  }
  return { on, put, look, seek, move }
}
const WAS = 'docs/deep/a.md'
const FILES = [WAS, 'docs/deep/b.md', 'docs/c.md', 'src/x/y.ts', '.git/config']

it.each([
  ['in its directory', (s: Shop) => s.move(WAS, 'docs/deep/new.md'), 'docs/deep/new.md'],
  ['one directory up', (s: Shop) => s.move(WAS, 'docs/a.md'), 'docs/a.md'],
  [
    'far away, with another name',
    (s: Shop) => s.move(WAS, 'src/x/z/other.txt'),
    'src/x/z/other.txt',
  ],
  ['with its directory', (s: Shop) => s.move('docs/deep', 'docs/deeper'), 'docs/deeper/a.md'],
  ['with a directory above', (s: Shop) => s.move('docs', 'src/x/papers'), 'src/x/papers/deep/a.md'],
  [
    'with its directory, and then by itself',
    (s: Shop) => {
      s.move('docs', 'papers')
      s.move('papers/deep/a.md', 'papers/deep/n.md')
    },
    'papers/deep/n.md',
  ],
  [
    'and was written to at once',
    (s: Shop) => {
      s.move(WAS, 'docs/n.md')
      s.put('docs/n.md', 'other words, and more of them')
    },
    'docs/n.md',
  ],
  [
    'by a command of git',
    (s: Shop) => {
      const git = (...asked: string[]) => execFileSync('git', ['-C', s.on('.'), ...asked])
      rmSync(s.on('.git'), { recursive: true })
      git('init', '-q')
      git('add', '-A')
      git('mv', WAS, 'docs/deep/g.md')
    },
    'docs/deep/g.md',
  ],
])('finds a file that was moved %s', async (_how, act, to) => {
  const s = shop(FILES)
  const { mark } = await s.look(WAS)
  act(s)
  expect(await s.seek(WAS, mark)).toEqual({ path: to, isWhole: true })
  expect((await s.look(to)).mark).toBe(mark)
})
type Shop = ReturnType<typeof shop>

it.each([
  [
    'a copy, once the first is removed',
    (s: Shop) => {
      copyFileSync(s.on(WAS), s.on('docs/deep/copy.md'))
      unlinkSync(s.on(WAS))
    },
  ],
  [
    'one of two names of it',
    (s: Shop) => {
      s.move(WAS, 'docs/one.md')
      linkSync(s.on('docs/one.md'), s.on('docs/two.md'))
    },
  ],
  [
    'one that was written anew in the place of the moved one',
    (s: Shop) => {
      s.move(WAS, 'docs/n.md')
      s.put('docs/n.tmp', WAS)
      s.move('docs/n.tmp', 'docs/n.md')
    },
  ],
  ['what git keeps', (s: Shop) => s.move(WAS, '.git/a.md')],
  ['anything, when it was removed', (s: Shop) => unlinkSync(s.on(WAS))],
])('does not take for the file %s', async (_what, act) => {
  const s = shop(FILES)
  const { mark } = await s.look(WAS)
  act(s)
  expect(await s.seek(WAS, mark)).toEqual({ path: null, isWhole: true })
})

it('knows no file with two names, which may be left under the other', async () => {
  const s = shop(FILES)
  linkSync(s.on(WAS), s.on('docs/two.md'))
  expect(await s.look(WAS)).not.toHaveProperty('mark')
})

it('tells the spelling the disk has when only that was changed', async context => {
  const s = shop(FILES)
  const { mark } = await s.look(WAS)
  s.move(WAS, 'docs/deep/A.md')
  const looked = await s.look(WAS).catch(() => null)
  if (looked === null) return context.skip('this volume tells upper case from lower')
  expect(looked).toMatchObject({ mark, spelled: 'docs/deep/A.md' })
  expect(await s.look('docs/deep/A.md')).not.toHaveProperty('spelled')
})

it('gives up when its time is over, and says that it did not look everywhere', async () => {
  let clock = 0
  const s = shop([...FILES, ...Array.from({ length: 200 }, (_, at) => `many/${at}/f`)], () => {
    clock += SEEK_MS / 10
    return clock
  })
  const { mark } = await s.look(WAS)
  s.move(WAS, 'many/199/far.md')
  expect(await s.seek(WAS, mark)).toEqual({ path: null, isWhole: false })
  s.move('many/199/far.md', 'docs/deep/near.md')
  expect(await s.seek(WAS, mark)).toMatchObject({ path: 'docs/deep/near.md' })
})
