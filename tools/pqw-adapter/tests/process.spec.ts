// @module-tag slow
// 归慢层：真的起子进程，等它被停掉。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { spawnExecutor } from '../src/process.ts'
import { scratch } from './support.ts'

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

it('a command past its time is stopped with what it started, and the outcome says so', async () => {
  const cwd = scratch()
  const child = `require('fs').writeFileSync('pid', String(process.pid)); for (;;);`
  const outcome = await spawnExecutor({
    command: process.execPath,
    args: [
      '-e',
      `require('child_process').spawnSync(process.execPath, ['-e', ${JSON.stringify(child)}])`,
    ],
    cwd,
    timeoutMs: 2_000,
  })
  expect(outcome).toMatchObject({ code: null, timedOut: true })
  const pid = Number(readFileSync(join(cwd, 'pid'), 'utf8'))
  await vi.waitFor(() => expect(isAlive(pid)).toBe(false), 10_000)
})

it('a command that ends in time answers as one without a limit', async () => {
  const run = (timeoutMs?: number) =>
    spawnExecutor({
      command: process.execPath,
      args: ['-e', "console.log('out'); process.exit(3)"],
      cwd: scratch(),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    })
  expect(await run(60_000)).toEqual({ code: 3, stdout: 'out\n', stderr: '' })
  expect(await run()).toEqual({ code: 3, stdout: 'out\n', stderr: '' })
  expect(process.listenerCount('SIGINT')).toBe(0)
})
