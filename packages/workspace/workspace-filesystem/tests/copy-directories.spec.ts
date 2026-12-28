import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { RelativePath } from '@omne-harness/workspace-contract'
import { localCopyDirectories } from '@omne-harness/workspace-filesystem'

let base: string
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'copy-directories-')))
})
afterEach(() => rm(base, { recursive: true, force: true }))

const put = async (path: string, text: string) => {
  await mkdir(dirname(join(base, path)), { recursive: true })
  await writeFile(join(base, path), text)
}
const textAt = (path: string) => readFile(join(base, path), 'utf8')
const bring = (...paths: readonly string[]) =>
  localCopyDirectories.bring({
    from: join(base, 'from'),
    to: join(base, 'to'),
    paths: paths as readonly RelativePath[],
  })

it('brings files and whole directories, and says what was not taken', async () => {
  await put('from/.env', 'SECRET=1')
  await put('from/.omne.local/skills/a/run.sh', 'run')
  await chmod(join(base, 'from/.omne.local/skills/a/run.sh'), 0o755)
  await put('outside/secret', 'not theirs')
  await symlink(join(base, 'outside'), join(base, 'from/way'))
  await symlink(join(base, 'outside/secret'), join(base, 'from/.omne.local/link'))
  const { brought, left } = await bring('.env', '.omne.local', 'none/at/all', 'way/secret', 'way')
  expect(left.toSorted()).toEqual(['.omne.local/link', 'none/at/all', 'way', 'way/secret'])
  expect(brought).toEqual(['.env', '.omne.local/skills/a/run.sh'])
  expect(await textAt('to/.env')).toBe('SECRET=1')
  expect((await stat(join(base, 'to/.omne.local/skills/a/run.sh'))).mode & 0o100).toBe(0o100)
})

it('leaves what the copy has already as it is', async () => {
  await put('from/config/a', 'theirs')
  await put('from/config/b', 'theirs')
  await put('to/config/a', 'of the checkpoint')
  expect(await bring('config')).toEqual({ brought: ['config/b'], left: [] })
  expect(await textAt('to/config/a')).toBe('of the checkpoint')
  expect(await textAt('to/config/b')).toBe('theirs')
})

it('passes by what it is told to, with all that is below it', async () => {
  for (const path of ['from/lib/a', 'from/lib/deep/b', 'from/lib/deep/er/c']) await put(path, 'x')
  const [from, to] = [join(base, 'from'), join(base, 'to')]
  const but = ['lib/deep'] as unknown as readonly RelativePath[]
  const paths = ['lib'] as unknown as readonly RelativePath[]
  const { brought } = await localCopyDirectories.bring({ from, to, paths, but })
  expect(brought).toEqual(['lib/a'])
})

it('tells whether something is there', async () => {
  await put('from/a', 'a')
  for (const path of ['from', 'from/a'])
    expect(await localCopyDirectories.isThere(join(base, path))).toBe(true)
  for (const path of ['gone', 'from/a/b'])
    expect(await localCopyDirectories.isThere(join(base, path))).toBe(false)
})

it('tells how much room is left', async () => {
  expect(await localCopyDirectories.freeBytes(base)).toBeGreaterThan(0)
  await expect(localCopyDirectories.freeBytes(join(base, 'gone'))).rejects.toThrow('ENOENT')
})
