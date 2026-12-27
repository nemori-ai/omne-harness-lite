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
  type LandingDeps,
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
  type InstanceId,
  type LineOfWork,
  type OperationId,
} from '@omne-harness/workspace-contract'
import { createGitCheckpoints } from '@omne-harness/workspace-copies-git'
import { DirectoryType, localCopyDirectories } from '@omne-harness/workspace-filesystem'
import { GitType } from '@omne-harness/workspace-git'
import { copyTermsIn } from '@omne-harness/workspace-local'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createHostContents } from '../../../src/rows/workspace/contents.ts'
import {
  createHostFilesEngine,
  hostObjectToken,
} from '../../../../../packages/execution/execution-environment-host-local/src/host-files.ts'
import { originRef } from '@omne-harness/execution-environment-contract'

const ALICE = fakeAccess(1)
const op = (text: string) => operationId(text) as OperationId
const FEE = lineOfWork('fee') as LineOfWork

let base: string
beforeEach(({ skip }) => {
  skip(process.platform === 'win32')
  base = realpathSync(mkdtempSync(join(tmpdir(), 'copies-landing-')))
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const put = (at: string, text: string) => writeFileSync(at, text)
const text = (at: string) => readFileSync(at, 'utf8')
const setAside = () => ({
  stateDirectory: join(base, 'state'),
  retainedBytes: 1_000_000,
  keepMs: 60_000,
})

/** A repository, a line with a copy of it, and who lands what the line did, over the files of this host. */
async function shopWithCopy() {
  const root = join(base, 'shop')
  const git = (...args: readonly string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@x', ...args], {
      cwd: root,
      encoding: 'utf8',
    })
  for (const directory of ['shop', 'shop/src', 'copies', 'state']) mkdirSync(join(base, directory))
  put(join(root, 'src/cart.ts'), '1\n2\n3\n4\n5\n')
  put(join(root, 'src/gone.ts'), 'gone\n')
  put(join(root, 'run.sh'), '#!/bin/sh\n')
  git('init', '--quiet', '-b', 'main')
  git('add', '-A')
  git('commit', '--quiet', '-m', 'start')

  const types = createManagementTypes()
  types.contribute(new DirectoryType())
  types.contribute(new GitType())
  const now = () => Date.now()
  const contents = createHostContents({ now, setAside })
  const deps = {
    authority: fakeAuthority(),
    store: createMemoryStore(),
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
  return {
    root,
    git,
    contents,
    source: at.instance,
    copy: built.roots[0]!.directory,
    finish: (pass = 'pass') =>
      copies.finish(ALICE, FEE, { pass: op(pass), about: 'adds the fee', uncheckedFor: null }),
    /** As a process that takes the landings up: it knows nothing but what is on record. */
    landings: (instead: Partial<LandingDeps> = {}) =>
      createLandings({
        ...deps,
        changes: {
          record: async () => ({ kind: 'recorded', position: 1 }),
          missed: async () => true,
        },
        permits: { mayWrite: async () => ({ kind: 'allowed' }) },
        checks: { check: async () => ({ kind: 'unchecked', reason: 'none' }) },
        ...instead,
      }),
  }
}

async function stepped(landings: ReturnType<typeof createLandings>, source: InstanceId) {
  let step = await landings.step(source)
  while (step.kind === 'more') step = await landings.step(source)
  return step
}

/** What the environment of this host writes, and not what stands for it: files, programs, new directories and removals. */
it('lands what a line did in its copy through the files of this host', async () => {
  const { root, git, source, copy, finish, landings } = await shopWithCopy()
  put(join(copy, 'src/cart.ts'), '1\nfee\n3\n4\n5\n')
  mkdirSync(join(copy, 'src/fee/deep'), { recursive: true })
  put(join(copy, 'src/fee/deep/new.ts'), 'new\n')
  chmodSync(join(copy, 'run.sh'), 0o755)
  rmSync(join(copy, 'src/gone.ts'))

  expect(await finish()).toMatchObject({ isOver: false })
  expect(await stepped(landings(), source)).toMatchObject({
    kind: 'ended',
    end: { kind: 'landed' },
  })
  expect(await finish()).toMatchObject({ isOver: true })
  expect(text(join(root, 'src/cart.ts'))).toBe('1\nfee\n3\n4\n5\n')
  expect(text(join(root, 'src/fee/deep/new.ts'))).toBe('new\n')
  expect(statSync(join(root, 'run.sh')).mode & 0o777).toBe(0o755)
  expect(existsSync(join(root, 'src/gone.ts'))).toBe(false)
  expect(git('status', '--porcelain').split('\n').filter(Boolean)).toEqual([
    ' M run.sh',
    ' M src/cart.ts',
    ' D src/gone.ts',
    '?? src/fee/',
  ])
})

it.each([
  ['goes together with what the line did', '1\n2\n3\n4\na person\n'],
  ['is about the same line', '1\na person\n3\n4\n5\n'],
])(
  'loses nothing a person wrote in the instant of the landing when it stops before that is on record, which %s',
  async (which, theirs) => {
    const { root, contents, source, copy, finish, landings } = await shopWithCopy()
    const cart = join(root, 'src/cart.ts')
    put(join(copy, 'src/cart.ts'), '1\nfee\n3\n4\n5\n')
    await finish()

    const { stateDirectory } = setAside()
    let isPutAside = false
    const crossed = createHostFilesEngine({
      stateDirectory,
      onStep: async step => {
        if (step === 'checked') put(cart, theirs)
      },
    }).facilityFor('landing', ALICE.tenant)
    /** The write as the environment makes it, and whoever asked for it is gone before it hears of its answer. */
    const dying: LandingDeps['contents'] = {
      ...contents,
      async write(at, asked) {
        if (asked.kind !== 'put' || asked.over === 'absent') throw new Error('one file is changed')
        const answer = await crossed.write({
          access: ALICE,
          binding: { kind: 'host_machine' },
          origin: originRef('landing'),
          requestId: 'landing',
          path: join(at.root, at.path),
          named: await hostObjectToken(join(at.root, at.path)),
          mode: 'replace',
          bytes: asked.bytes,
          expected: { digest: asked.over },
        })
        isPutAside = answer.kind === 'done' && answer.value.kept !== undefined
        throw new Error('killed')
      },
    }
    expect(await stepped(landings({ contents: dying }), source)).toMatchObject({ kind: 'hindered' })
    expect([isPutAside, text(cart)]).toEqual([true, '1\nfee\n3\n4\n5\n'])

    const settled = () => stepped(landings(), source)
    const kind = which === 'is about the same line' ? 'clashing' : 'brought-in'
    expect(await settled()).toMatchObject({ end: { kind: 'sent-back', rework: { kind } } })
    expect(text(join(copy, 'src/cart.ts'))).toContain('a person')
    put(join(copy, 'src/cart.ts'), text(join(copy, 'src/cart.ts')).replace(/^[<>=].*\n/gmu, ''))
    await finish('again')
    expect(await settled()).toMatchObject({ end: { kind: 'landed' } })
    expect(text(cart)).toContain('a person')
    expect(text(cart)).toContain('fee')
  },
)
