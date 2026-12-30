import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { domainFileOf, domainFilesUnder } from '../src/domain-file.ts'

const { resolved } = vi.hoisted(() => ({ resolved: { times: 0 } }))
vi.mock('node:fs', async original => {
  const real = await original<typeof import('node:fs')>()
  const native = (path: string): string => {
    resolved.times += 1
    return real.realpathSync.native(path)
  }
  return { ...real, realpathSync: Object.assign(native, { native }) }
})

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'domain-files-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

it('names the file the plain way names, through a linked root and before the root is made', async () => {
  await symlink(join(root, 'real'), join(root, 'linked'))
  await mkdir(join(root, 'real'))
  for (const storageRoot of [join(root, 'linked'), join(root, 'not-yet')])
    for (const domain of ['session/a/b', 'system.identity'])
      expect(domainFilesUnder(storageRoot)(domain)).toBe(domainFileOf(storageRoot, domain))
})

it('resolves the root once, however many files it names', async () => {
  await mkdir(join(root, 'domains'))
  const fileOf = domainFilesUnder(root)
  resolved.times = 0
  for (let index = 0; index < 50; index += 1) fileOf(`session/a/${String(index)}`)
  expect(resolved.times).toBe(1)
})
