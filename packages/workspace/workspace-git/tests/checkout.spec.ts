// @module-tag slow
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { GitType } from '@omne-harness/workspace-git'
import { sandbox } from './repositories.ts'

const IDENTITY = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid']
let box: Awaited<ReturnType<typeof sandbox>>
let root: string
const git = (...args: string[]) =>
  execFileSync('git', [...IDENTITY, ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' })
const tryGit = (...args: string[]) => {
  try {
    git(...args)
  } catch {
    // It stops at the clash, which is what is wanted.
  }
}
const commit = (text: string) => {
  writeFileSync(join(root, 'a'), text)
  git('add', '.')
  git('commit', '-q', '-m', text)
}

beforeEach(async () => {
  box = await sandbox()
  root = join(box.root, 'shop')
  mkdirSync(root)
  git('init', '-q', '-b', 'main')
  commit('one')
  git('checkout', '-q', '-b', 'feature/free-shipping')
  commit('two')
  git('checkout', '-q', 'main')
  commit('three')
})
afterEach(() => box.dispose())

const checkout = (directory = root) => new GitType().checkout(directory)

it('tells the branch by its whole name, and none where a commit is checked out', async () => {
  expect(await checkout()).toEqual({ ok: { branch: 'main', detachedAt: null, underWay: null } })
  git('checkout', '-q', 'feature/free-shipping')
  expect(await checkout()).toEqual({
    ok: {
      branch: 'feature/free-shipping',
      detachedAt: null,
      underWay: null,
    },
  })
  git('checkout', '-q', '--detach')
  expect(await checkout()).toEqual({
    ok: { branch: null, detachedAt: git('rev-parse', 'HEAD').trim(), underWay: null },
  })
  expect(await checkout(box.root)).toEqual({ refused: 'not-a-working-copy' })
})

it.each([
  ['merge', ['merge', 'feature/free-shipping']],
  ['rebase', ['rebase', 'feature/free-shipping']],
  ['cherry-pick', ['cherry-pick', 'feature/free-shipping']],
  ['revert', ['revert', '--no-edit', 'HEAD~1']],
] as const)('tells that a %s has been begun, until it is ended', async (underWay, args) => {
  tryGit(...args)
  expect(await checkout()).toMatchObject({ ok: { underWay } })
  git(args[0], '--abort')
  expect(await checkout()).toEqual({ ok: { branch: 'main', detachedAt: null, underWay: null } })
})

it('looks at the working copy asked about, not at another one of the same repository', async () => {
  const other = join(box.root, 'other')
  git('worktree', 'add', '-q', '-b', 'side', other)
  tryGit('merge', 'feature/free-shipping')
  expect(await checkout(other)).toEqual({
    ok: { branch: 'side', detachedAt: null, underWay: null },
  })
})
