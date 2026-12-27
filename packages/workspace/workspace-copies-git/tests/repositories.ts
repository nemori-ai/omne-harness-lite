import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, lstat, mkdir, readFile, readdir, readlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { Checkpoints, CopyTrouble, CheckpointId } from '@omne-harness/workspace-contract'
import {
  createGitCheckpoints,
  type GitCheckpointsOptions,
} from '@omne-harness/workspace-copies-git'
import { scratch } from './scratch.ts'

const run = promisify(execFile)
/** What a person does with git: with settings of their own out of the way. */
export async function git(at: string, ...args: readonly string[]): Promise<string> {
  const settings = ['-c', 'user.name=w', '-c', 'user.email=w@x', '-c', 'core.hooksPath=/dev/null']
  const env = { PATH: process.env['PATH'], HOME: at, GIT_CONFIG_NOSYSTEM: '1' }
  const { stdout } = await run('git', [...settings, ...args], { cwd: at, env })
  return stdout.trimEnd()
}

export async function put(root: string, files: Readonly<Record<string, string | Uint8Array>>) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
}

/** Every file below, by path: what kind it is, whether it is a program, and its bytes. */
export async function treeOf(
  root: string,
  isLeftOut: (path: string) => boolean = path => path === '.git',
): Promise<Readonly<Record<string, string>>> {
  const found: Record<string, string> = {}
  const walk = async (at: string): Promise<void> => {
    for (const name of await readdir(join(root, at))) {
      const path = at === '' ? name : `${at}/${name}`
      if (isLeftOut(path)) continue
      const stat = await lstat(join(root, path))
      if (stat.isDirectory()) await walk(path)
      else if (stat.isSymbolicLink()) found[path] = `link ${await readlink(join(root, path))}`
      else {
        const digest = createHash('sha256').update(await readFile(join(root, path)))
        found[path] = `${(stat.mode & 0o100) === 0 ? 'file' : 'program'} ${digest.digest('hex')}`
      }
    }
  }
  await walk('')
  return found
}

export function done<T extends { kind: string }>(answer: T): Exclude<T, CopyTrouble> {
  if (['unsupported', 'unavailable', 'gone'].includes(answer.kind))
    throw new Error(JSON.stringify(answer))
  return answer as Exclude<T, CopyTrouble>
}

export async function world(options: Partial<GitCheckpointsOptions> = {}) {
  const place = await scratch()
  const store = createGitCheckpoints({
    person: null,
    ...options,
    scratchDirectory: join(place.base, 'merging'),
    repositoriesDirectory: join(place.base, 'kept'),
    copiesDirectory: join(place.base, 'copies'),
  })
  const checkpoints: Checkpoints = store.checkpointsOf('shop')
  const source = join(place.base, 'shop')
  await mkdir(source)
  const text = async (checkpoint: CheckpointId, path: string) => {
    const read = done(await checkpoints.read(checkpoint, path as never, 1_000_000))
    return read.kind === 'file' ? new TextDecoder().decode(read.bytes) : read
  }
  return {
    ...place,
    store,
    checkpoints,
    source,
    text,
    copyAt: (name: string) => join(place.base, 'copies', name, 'shop'),
    async record(directory = source, line = 'source', as: 'plain' | 'working-copy' = 'plain') {
      const isCopy = directory.startsWith(join(place.base, 'copies'))
      if (isCopy && !existsSync(join(directory, '..', '.omne-left-out')))
        done(await checkpoints.leaveOut({ directory, as, paths: [] }))
      return done(await checkpoints.record({ directory, as, line }))
    },
  }
}
export type World = Awaited<ReturnType<typeof world>>

/** A repository with a commit, a change that is not committed and a file git does not know. */
export async function shop({ source }: World): Promise<void> {
  await git(source, 'init', '--quiet', '-b', 'main')
  await put(source, {
    '.gitignore': 'node_modules\n*.log\n',
    'src/cart.ts': '1\n2\n3\n4\n5\n6\n7\n',
    'src/price.ts': 'price\n',
    'run.sh': '#!/bin/sh\n',
    'kept.log': 'kept although ignored\n',
  })
  await chmod(join(source, 'run.sh'), 0o755)
  await git(source, 'add', '-A')
  await git(source, 'add', '-f', 'kept.log')
  await git(source, 'commit', '--quiet', '-m', 'start')
  await put(source, {
    'src/cart.ts': 'one, not committed\n2\n3\n4\n5\n6\n7\n',
    'notes.md': 'not known to git\n',
    'node_modules/zod/index.js': 'ignored\n',
    'app.log': 'ignored\n',
  })
}
