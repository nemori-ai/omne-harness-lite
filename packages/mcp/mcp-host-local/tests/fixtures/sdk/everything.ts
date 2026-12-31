import { spawn, type ChildProcess } from 'node:child_process'
import { connect } from 'node:net'
import { fileURLToPath } from 'node:url'
import { isConnectionTarget, type ConnectionTarget } from '@omne-harness/mcp-contract'
import { track } from '../scripted/children.ts'

const BIN = fileURLToPath(
  new URL(
    '../../../node_modules/@modelcontextprotocol/server-everything/dist/index.js',
    import.meta.url,
  ),
)

async function freePort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 40_000)
    if (!(await reachable(port))) return port
  }
}

function reachable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = connect({ host: '127.0.0.1', port })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })
}

export type EverythingServer = Readonly<{
  target: ConnectionTarget
  port: number
  close(): Promise<void>
}>

export async function everythingHttp(mode: 'sse' | 'streamableHttp'): Promise<EverythingServer> {
  const port = await freePort()
  const child: ChildProcess = spawn(process.execPath, [BIN, mode], {
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'ignore', 'pipe'],
    detached: true,
  })
  track(child, () => {
    if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL')
  })
  let said = ''
  child.stderr?.setEncoding('utf8').on('data', (text: string) => (said += text))
  let gone = false
  const exited = new Promise<void>(resolve =>
    child.once('exit', () => {
      gone = true
      resolve()
    }),
  )
  // The test that asks for the server bounds the wait; a server that went down will never listen.
  while (!(await reachable(port))) {
    if (gone) throw new Error(`server-everything ${mode} went down before it listened: ${said}`)
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  const text = `http://127.0.0.1:${port}/${mode === 'sse' ? 'sse' : 'mcp'}`
  if (!isConnectionTarget(text)) throw new Error(`not a connection target: ${text}`)
  return {
    target: text,
    port,
    async close() {
      if (child.exitCode === null && child.signalCode === null && child.pid !== undefined)
        process.kill(-child.pid, 'SIGKILL')
      await exited
    },
  }
}
