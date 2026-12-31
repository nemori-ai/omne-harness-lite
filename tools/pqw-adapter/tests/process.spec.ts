// @module-tag slow
// 归慢层：真的起子进程，等它被停掉。
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished, vi } from 'vitest'
import { untilSignalled, type Command, type Outcome } from '../src/process.ts'
import { scratch } from './support.ts'

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function runOne(command: Command): Promise<Outcome> {
  let outcome: Outcome | undefined
  await untilSignalled(async run => {
    outcome = await run(command)
    return 0
  })
  if (outcome === undefined) throw new Error('the command was stopped')
  return outcome
}

it('a command past its time is stopped with what it started, and the outcome says so', async () => {
  const cwd = scratch()
  const child = `require('fs').writeFileSync('pid', String(process.pid)); for (;;);`
  const outcome = await runOne({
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
    runOne({
      command: process.execPath,
      args: ['-e', "console.log('out'); process.exit(3)"],
      cwd: scratch(),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    })
  expect(await run(60_000)).toEqual({ code: 3, stdout: 'out\n', stderr: '' })
  expect(await run()).toEqual({ code: 3, stdout: 'out\n', stderr: '' })
  expect(process.listenerCount('SIGINT')).toBe(0)
})

const PROCESS = pathToFileURL(join(import.meta.dirname, '../src/process.ts')).href

// 每条命令起一个不理 SIGTERM、也不占命令管道的孩子：只有整组停掉才停得掉它。
const LANES = `
import { writeFileSync } from 'node:fs'
import { untilSignalled } from ${JSON.stringify(PROCESS)}
const child = "process.on('SIGTERM', () => {}); require('fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)"
const command = (pid, limit) => ({
  command: process.execPath,
  args: ['-e', "require('child_process').spawnSync(process.execPath, ['-e', process.argv[1], process.argv[2]], { stdio: 'ignore' })", child, pid],
  cwd: process.cwd(),
  ...limit,
})
process.exitCode = await untilSignalled(async run => {
  const lane = async (at, limit) => {
    await run(command('pid-' + at, limit))
    await run(command('next-' + at, limit))
  }
  try {
    await Promise.all([lane(0, { timeoutMs: 60_000 }), lane(1, { timeoutMs: 60_000 }), lane(2, {})])
    return 0
  } finally {
    writeFileSync('undone', '')
  }
})
`

it('a signal stops every command under way, starts no other, and lets the caller undo its own', async () => {
  const cwd = scratch()
  writeFileSync(join(cwd, 'lanes.mjs'), LANES)
  const main = spawn(process.execPath, ['lanes.mjs'], { cwd, stdio: 'ignore' })
  const ended = once(main, 'exit')
  const files = [0, 1, 2].map(at => join(cwd, `pid-${String(at)}`))
  await vi.waitFor(() => expect(files.every(existsSync)).toBe(true), 30_000)
  const pids = await vi.waitFor(() => {
    const read = files.map(file => Number(readFileSync(file, 'utf8')))
    expect(read.every(pid => pid > 0)).toBe(true)
    return read
  })
  onTestFinished(() => {
    for (const pid of pids.filter(isAlive)) process.kill(pid, 'SIGKILL')
  })
  main.kill('SIGTERM')
  expect(await ended).toEqual([143, null])
  await vi.waitFor(() => expect(pids.filter(isAlive)).toEqual([]), 5_000)
  expect(existsSync(join(cwd, 'undone'))).toBe(true)
  expect([0, 1, 2].filter(at => existsSync(join(cwd, `next-${String(at)}`)))).toEqual([])
})
