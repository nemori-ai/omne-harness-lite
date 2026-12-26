import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { anyWorkingBelow } from '../src/index.ts'

let base: string
let child: ChildProcess | undefined
beforeEach(async ({ skip }) => {
  skip(process.platform === 'win32')
  base = await realpath(await mkdtemp(join(tmpdir(), 'working-below-')))
})
afterEach(async () => {
  child?.kill('SIGKILL')
  child = undefined
  await rm(base, { recursive: true, force: true })
})

it('tells of a process that works below a directory until it is gone, and of none beside it', async () => {
  const deep = join(base, '一份 copy', 'deep')
  await mkdir(deep, { recursive: true })
  await mkdir(join(base, '一份 copy too'))
  expect(await anyWorkingBelow(join(base, '一份 copy'))).toBe('none')
  child = spawn(
    process.execPath,
    ['-e', 'process.stdout.write("up"); setInterval(() => {}, 1e6)'],
    {
      cwd: deep,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  )
  await once(child.stdout!, 'data')
  expect(await anyWorkingBelow(join(base, '一份 copy'))).toBe('some')
  expect(await anyWorkingBelow(deep)).toBe('some')
  expect(await anyWorkingBelow(join(base, '一份 copy too'))).toBe('none')
  const gone = once(child, 'exit')
  child.kill('SIGKILL')
  await gone
  expect(await anyWorkingBelow(join(base, '一份 copy'))).toBe('none')
})

it('tells of none below a directory that is not there', async () => {
  expect(await anyWorkingBelow(join(base, 'gone'))).toBe('none')
})
