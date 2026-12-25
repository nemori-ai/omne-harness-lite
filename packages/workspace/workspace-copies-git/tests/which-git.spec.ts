import { chmod, mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createGitCopies } from '@omne-harness/workspace-copies-git'
import { mergedText, scratch, versions } from './scratch.ts'

let place: Awaited<ReturnType<typeof scratch>>

beforeEach(async () => {
  place = await scratch()
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await place.clear()
})

async function program(path: string, script: string) {
  await writeFile(path, `#!/bin/sh\n${script}\n`)
  await chmod(path, 0o755)
  return path
}

const simple = versions('1\n2\n3\n4\n5\n', 'one\n2\n3\n4\n5\n', '1\n2\n3\n4\nfive\n')

it.skipIf(process.platform === 'win32')(
  'merges the same whatever the user set for git and whatever the server was started with',
  async () => {
    const { base } = place
    const [home, bin, traces] = [join(base, 'home'), join(base, 'bin'), join(base, 'traces')]
    for (const directory of [home, bin, traces]) await mkdir(directory)
    const trace = await program(join(bin, 'trace'), `touch '${traces}/'"$$"; exit 1`)
    await program(join(bin, 'git'), `touch '${traces}/git'; exit 1`)
    await writeFile(
      join(home, '.gitconfig'),
      `[merge]\n\tconflictStyle = diff3\n[diff]\n\texternal = ${trace}\n\tcontext = 9\n\tnoprefix = true\n[core]\n\tattributesFile = ${home}/attributes\n\thooksPath = ${bin}\n\tfsmonitor = ${trace}\n\tpager = ${trace}\n[merge "ours"]\n\tdriver = ${trace}\n[init]\n\ttemplateDir = ${home}\n[color]\n\tui = always\n`,
    )
    await writeFile(join(home, 'attributes'), '* merge=ours -text diff=mine\n')
    for (const [name, value] of Object.entries({
      HOME: home,
      XDG_CONFIG_HOME: home,
      PATH: bin,
      GIT_DIR: join(base, 'nowhere'),
      GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
      GIT_CONFIG_SYSTEM: join(home, '.gitconfig'),
      GIT_CONFIG_PARAMETERS: "'merge.conflictstyle=diff3'",
      GIT_EXTERNAL_DIFF: trace,
      GIT_TRACE: join(traces, 'trace'),
      GIT_OBJECT_DIRECTORY: join(base, 'nowhere'),
    }))
      vi.stubEnv(name, value)

    const copies = createGitCopies({ scratchDirectory: join(base, 'merging') })
    expect(mergedText(await copies.mergeFile(simple))).toBe('one\n2\n3\n4\nfive\n')
    expect(await copies.mergeFile(versions('1\n', '2\n', '3\n'))).toMatchObject({
      kind: 'overlapping',
    })
    expect(await readdir(traces)).toEqual([])
  },
)

it('says that it cannot merge, and why, where there is no git or one too old', async () => {
  const { base } = place
  const missing = createGitCopies({ scratchDirectory: base, git: join(base, 'none') })
  expect(await missing.mergeFile(simple)).toEqual({
    kind: 'unsupported',
    reason: 'Merging needs git 2.40 or newer; none is installed.',
  })
  if (process.platform === 'win32') return
  const old = await program(join(base, 'old'), 'echo "git version 2.39.5 (Apple Git-154)"')
  expect(await createGitCopies({ scratchDirectory: base, git: old }).mergeFile(simple)).toEqual({
    kind: 'unsupported',
    reason: `Merging needs git 2.40 or newer; ${old} says: git version 2.39.5 (Apple Git-154).`,
  })
})

it.skipIf(process.platform === 'win32')(
  'answers unavailable when git breaks or does not end, and finds it again when it is back',
  async () => {
    const { base } = place
    const git = join(base, 'git')
    const copies = createGitCopies({
      scratchDirectory: join(base, 'merging'),
      git,
      timeoutMs: 1_000,
    })
    await program(git, 'exec sleep 30')
    expect(await copies.mergeFile(simple)).toEqual({
      kind: 'unavailable',
      reason: 'git version took more than 1000 ms',
    })
    await program(
      git,
      'case "$1" in version) echo git version 9.9;; *) echo broken >&2; exit 3;; esac',
    )
    expect(await copies.mergeFile(simple)).toEqual({ kind: 'unavailable', reason: 'broken' })
    await program(git, 'case "$1" in version) echo git version 9.9;; *) exec sleep 30;; esac')
    expect(await copies.mergeFile(simple)).toEqual({
      kind: 'unavailable',
      reason: 'git init took more than 1000 ms',
    })
    await program(git, 'exec /usr/bin/git "$@"')
    expect(await copies.mergeFile(simple)).toMatchObject({ kind: 'merged' })
    expect(await readdir(join(base, 'merging'))).toEqual([])
  },
)
