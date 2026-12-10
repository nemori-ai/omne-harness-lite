import { spawn, type ChildProcess } from 'node:child_process'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { spawnTree, watchLifeline, type Tree } from '../src/process-tree.ts'

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const until = async (check: () => boolean, boundMs: number): Promise<boolean> => {
  const deadline = Date.now() + boundMs
  while (Date.now() < deadline) {
    if (check()) return true
    await sleep(25)
  }
  return check()
}

const firstLine = (child: ChildProcess): Promise<string> =>
  new Promise((resolve, reject) => {
    let received = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      received += chunk
      const end = received.indexOf('\n')
      if (end >= 0) resolve(received.slice(0, end))
    })
    child.once('error', reject)
  })

const left: Array<Tree | ChildProcess> = []

afterEach(() => {
  for (const entry of left.splice(0)) {
    try {
      if ('reap' in entry) void entry.reap(500)
      else entry.kill('SIGKILL')
    } catch {}
  }
})

describe('spawnTree', () => {
  it('leads its own process group and reap takes the root and its descendants', async () => {
    const tree = spawnTree({
      executable: process.execPath,
      args: [fixture('process-tree-root.mjs')],
      stdio: ['ignore', 'pipe', 'pipe', 'ignore'],
    })
    left.push(tree)
    const { root, grand } = JSON.parse(await firstLine(tree.child)) as {
      root: number
      grand: number
    }
    expect(root).toBe(tree.pid)
    expect(alive(grand)).toBe(true)
    await expect(tree.reap(2_000)).resolves.toBe('gone')
    expect(tree.child.exitCode !== null || tree.child.signalCode !== null).toBe(true)
    expect(await until(() => !alive(grand), 2_000)).toBe(true)
  })

  it('takes the descendants even after the root has already exited', async () => {
    const tree = spawnTree({
      executable: process.execPath,
      args: [fixture('process-tree-root.mjs'), 'exit'],
      stdio: ['ignore', 'pipe', 'pipe', 'ignore'],
    })
    left.push(tree)
    const { grand } = JSON.parse(await firstLine(tree.child)) as { root: number; grand: number }
    await new Promise<void>(resolve => tree.child.once('exit', () => resolve()))
    expect(alive(grand)).toBe(true)
    await expect(tree.reap(2_000)).resolves.toBe('gone')
    expect(await until(() => !alive(grand), 2_000)).toBe(true)
  })

  it('leaves trees it did not start alone', async () => {
    const sibling = spawn(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], {
      stdio: 'ignore',
    })
    left.push(sibling)
    const tree = spawnTree({
      executable: process.execPath,
      args: [fixture('process-tree-root.mjs')],
      stdio: ['ignore', 'pipe', 'pipe', 'ignore'],
    })
    left.push(tree)
    await firstLine(tree.child)
    await tree.reap(2_000)
    expect(sibling.pid !== undefined && alive(sibling.pid)).toBe(true)
  })

  it.skipIf(process.platform === 'win32')(
    'answers gone when the root is already gone',
    async () => {
      const tree = spawnTree({
        executable: process.execPath,
        args: ['-e', ''],
        stdio: 'ignore',
      })
      left.push(tree)
      await new Promise<void>(resolve => tree.child.once('exit', () => resolve()))
      await expect(tree.reap(500)).resolves.toBe('gone')
    },
  )
})

describe('watchLifeline', () => {
  it('calls back once when the source ends', async () => {
    const source = new PassThrough()
    let calls = 0
    const stop = watchLifeline(source, () => (calls += 1))
    source.end()
    source.destroy()
    await sleep(50)
    expect(calls).toBe(1)
    stop()
    expect(calls).toBe(1)
  })

  it('stops calling back after it is disposed', async () => {
    const source = new PassThrough()
    let calls = 0
    const stop = watchLifeline(source, () => (calls += 1))
    stop()
    source.end()
    await sleep(50)
    expect(calls).toBe(0)
  })

  it.skipIf(process.platform === 'win32')('ends the child when its parent is killed', async () => {
    const parent = spawn(process.execPath, [fixture('process-tree-parent.ts')], {
      stdio: ['ignore', 'pipe', 'pipe', 'ignore'],
    })
    left.push(parent)
    const pid = Number(await firstLine(parent))
    expect(alive(pid)).toBe(true)
    await sleep(200)
    expect(alive(pid)).toBe(true)
    parent.kill('SIGKILL')
    expect(await until(() => !alive(pid), 3_000)).toBe(true)
  })
})
