import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createCopies,
  createGovernance,
  createLandings,
  createManagementTypes,
} from '@omne-harness/workspace'
import {
  createMemoryStore,
  fakeAccess,
  fakeAuthority,
  fakeMinting,
} from '@omne-harness/workspace/testing'
import {
  lineOfWork,
  operationId,
  type LineOfWork,
  type OperationId,
} from '@omne-harness/workspace-contract'
import { createGitCheckpoints } from '@omne-harness/workspace-copies-git'
import { DirectoryType, localCopyDirectories } from '@omne-harness/workspace-filesystem'
import { GitType } from '@omne-harness/workspace-git'
import { copyTermsIn } from '@omne-harness/workspace-local'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createHostContents } from '../../../src/rows/workspace/contents.ts'

const ALICE = fakeAccess(1)
const op = (text: string) => operationId(text) as OperationId
const FEE = lineOfWork('fee') as LineOfWork

let base: string
beforeEach(({ skip }) => {
  skip(process.platform === 'win32')
  base = realpathSync(mkdtempSync(join(tmpdir(), 'copies-landing-')))
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

/** What the environment of this host writes, and not what stands for it: files, programs, new directories and removals. */
it('lands what a line did in its copy through the files of this host', async () => {
  const root = join(base, 'shop')
  const put = (at: string, text: string) => writeFileSync(at, text)
  const git = (...args: readonly string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@x', ...args], {
      cwd: root,
      encoding: 'utf8',
    })
  for (const directory of ['shop', 'shop/src', 'copies', 'state']) mkdirSync(join(base, directory))
  put(join(root, 'src/cart.ts'), '1\n2\n3\n')
  put(join(root, 'src/gone.ts'), 'gone\n')
  put(join(root, 'run.sh'), '#!/bin/sh\n')
  git('init', '--quiet', '-b', 'main')
  git('add', '-A')
  git('commit', '--quiet', '-m', 'start')

  const types = createManagementTypes()
  types.contribute(new DirectoryType())
  types.contribute(new GitType())
  const store = createMemoryStore()
  const now = () => Date.now()
  const contents = createHostContents({
    now,
    setAside: () => ({
      stateDirectory: join(base, 'state'),
      retainedBytes: 1_000_000,
      keepMs: 60_000,
    }),
  })
  const deps = {
    authority: fakeAuthority(),
    store,
    types,
    minting: fakeMinting(),
    node: 'node-1',
    contents,
    copies: createGitCheckpoints({
      person: null,
      scratchDirectory: join(base, 'merging'),
      repositoriesDirectory: join(base, 'kept'),
      copiesDirectory: join(base, 'copies'),
      namesLeftOut: ['.omne-held-*', '.omne-new-*', '.omne-copy-*'],
    }),
    directories: localCopyDirectories,
    processes: { anyBelow: async () => 'none' as const },
    uses: { isInUse: async () => true },
    terms: async () => copyTermsIn({}),
    copiesDirectory: join(base, 'copies'),
    now,
    diagnose: (found: string) => expect(found).toBe(''),
  }
  const registered = await createGovernance(deps).register(ALICE, {
    operation: op('register'),
    address: root,
  })
  if (registered.kind !== 'done') throw new Error(registered.kind)
  const at = registered.value
  const copies = createCopies(deps)
  const built = await copies.build(ALICE, {
    operation: op('build'),
    line: FEE,
    name: '运费',
    roots: [{ ...at, isReadOnly: false }],
  })
  if (built.kind !== 'built') throw new Error(JSON.stringify(built))
  const copy = built.roots[0]!.directory
  put(join(copy, 'src/cart.ts'), '1\nfee\n3\n')
  mkdirSync(join(copy, 'src/fee/deep'), { recursive: true })
  put(join(copy, 'src/fee/deep/new.ts'), 'new\n')
  chmodSync(join(copy, 'run.sh'), 0o755)
  rmSync(join(copy, 'src/gone.ts'))

  const asked = { pass: op('pass'), about: 'adds the fee', uncheckedFor: null }
  expect(await copies.finish(ALICE, FEE, asked)).toMatchObject({ isOver: false })
  const landings = createLandings({
    ...deps,
    changes: { record: async () => ({ kind: 'recorded', position: 1 }), missed: async () => true },
    permits: { mayWrite: async () => ({ kind: 'allowed' }) },
    checks: { check: async () => ({ kind: 'unchecked', reason: 'none' }) },
  })
  expect(await landings.step(at.instance)).toMatchObject({ kind: 'ended', end: { kind: 'landed' } })
  expect(await copies.finish(ALICE, FEE, asked)).toMatchObject({ isOver: true })
  expect(readFileSync(join(root, 'src/cart.ts'), 'utf8')).toBe('1\nfee\n3\n')
  expect(readFileSync(join(root, 'src/fee/deep/new.ts'), 'utf8')).toBe('new\n')
  expect(statSync(join(root, 'run.sh')).mode & 0o777).toBe(0o755)
  expect(existsSync(join(root, 'src/gone.ts'))).toBe(false)
  expect(git('status', '--porcelain').split('\n').filter(Boolean)).toEqual([
    ' M run.sh',
    ' M src/cart.ts',
    ' D src/gone.ts',
    '?? src/fee/',
  ])
})
