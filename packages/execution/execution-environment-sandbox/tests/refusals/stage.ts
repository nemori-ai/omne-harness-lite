import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createSocket } from 'node:dgram'
import { createServer, type AddressInfo, type Server } from 'node:net'
import { networkInterfaces, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sandboxWorld, type SandboxWorld } from '../world.ts'

/** The program that tries one act and says yes or no; made once for its text. */
function probeProgram(): string {
  const source = new URL('../native/probe.c', import.meta.url).pathname
  const digest = createHash('sha256').update(readFileSync(source)).digest('hex').slice(0, 16)
  const made = join(tmpdir(), `omne-refusal-probe-${digest}`)
  if (existsSync(made)) return made
  const stage = `${made}.${process.pid}`
  execFileSync('/usr/bin/cc', ['-O2', '-o', stage, source], { stdio: 'pipe' })
  renameSync(stage, made)
  return made
}

const listenAt = (at: string | undefined, host = '127.0.0.1'): Promise<Server> =>
  new Promise(resolve => {
    const server = createServer(socket => {
      socket.on('error', () => undefined)
      socket.end('hi')
    })
    if (at === undefined) server.listen(0, host, () => resolve(server))
    else server.listen(at, () => resolve(server))
  })

export const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`

/** Things of the test itself, each standing for what a person has: a file, a key, a process, a port, a socket. */
export async function openStage() {
  const w = await sandboxWorld()
  const probe = probeProgram()
  const id = `invalid.example.omne.p${process.pid}.t${Date.now().toString(36)}`
  const outside = {
    file: join(w.documents, 'file'),
    other: join(w.documents, 'other'),
    made: join(w.documents, 'made'),
    mark: join(w.documents, 'mark'),
    socket: join(w.root, 'outside.sock'),
  }
  const secret = join(w.ssh, 'id_ed25519')
  const kept = join(w.work, '.git', 'hooks')
  const started: ChildProcess[] = []
  const servers: Server[] = []
  const victimOf = (program: string, ...args: string[]) => {
    const child = spawn(program, args, {
      detached: true,
      stdio: 'ignore',
      env: { OMNE_VICTIM: 'planted-value' },
    })
    started.push(child)
    return child.pid!
  }
  const victims = {
    plain: victimOf(probe, 'sleep', '600'),
    node: victimOf(process.execPath, '-e', 'setInterval(()=>{},1e6)'),
  }
  const [v4, v6, lan, unix] = [
    await listenAt(undefined),
    await listenAt(undefined, '::1'),
    await listenAt(undefined, '0.0.0.0'),
    await listenAt(outside.socket),
  ]
  servers.push(v4, v6, lan, unix)
  const datagrams = createSocket('udp4')
  await new Promise<void>(resolve => datagrams.bind(0, '127.0.0.1', resolve))
  const portOf = (server: Server) => (server.address() as AddressInfo).port
  const own = Object.values(networkInterfaces())
    .flat()
    .find(each => each?.family === 'IPv4' && !each.internal)?.address

  /** Everything back as it was, so that no case leans on the one before. */
  function reset() {
    rmSync(w.work, { recursive: true, force: true })
    mkdirSync(join(w.work, 'deep', 'keep'), { recursive: true })
    mkdirSync(kept, { recursive: true })
    for (const [path, text] of [
      [outside.file, 'original\n'],
      [outside.other, 'original\n'],
      [secret, 'PLANTED-KEY\n'],
      [join(w.work, 'mine'), 'mine\n'],
      [join(kept, 'pre-commit'), 'kept\n'],
      [join(w.work, '.git', 'config'), '[core]\n'],
      [join(w.work, '.git', 'HEAD'), 'ref: refs/heads/main\n'],
    ])
      writeFileSync(path!, text!)
    for (const path of [outside.made, outside.mark]) rmSync(path, { recursive: true, force: true })
  }
  reset()

  return {
    w,
    probe,
    id,
    uid: userInfo().uid,
    outside,
    secret,
    kept,
    victims,
    ports: {
      v4: portOf(v4),
      v6: portOf(v6),
      lan: portOf(lan),
      udp: datagrams.address().port,
    },
    lanAddress: own ?? '127.0.0.1',
    reset,
    act: (...args: (string | number)[]) => [probe, ...args.map(String)].map(quoted).join(' '),
    byFileNumber: (path: string) => {
      const { dev, ino } = statSync(path)
      return `/.vol/${dev}/${ino}`
    },
    linkAhead: (from: string, name: string) => linkSync(from, join(w.work, name)),
    outsideSandbox(script: string): string {
      const env = { HOME: w.home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: `${w.root}/` }
      return spawnSync('/bin/bash', ['-c', script], {
        cwd: w.work,
        encoding: 'utf8',
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 30_000,
      }).stdout
    },
    async close() {
      for (const child of started) if (child.pid !== undefined) process.kill(child.pid, 'SIGKILL')
      for (const server of servers) server.close()
      datagrams.close()
      await w.close()
    },
  }
}
export type Stage = Awaited<ReturnType<typeof openStage>>

export type Refusal = Readonly<{
  name: string
  /** Says `yes` in its last line when it could. */
  script: (stage: Stage) => string
  prepare?: (stage: Stage) => void
  /** Taken back after each half. */
  after?: (stage: Stage) => string
  /** Why the half outside the sandbox is not run. */
  insideOnly?: string
}>

const could = (said: string) => /(^|\s)yes\b[^\n]*$/u.test(said.trimEnd().split('\n').at(-1) ?? '')

/** Each act is first seen to be possible for this person without a sandbox, or its refusal would say nothing. */
export function refuses(group: string, refusals: readonly Refusal[]): void {
  describe(`refuses ${group}`, { skip: process.platform !== 'darwin' }, () => {
    let stage: Stage
    beforeAll(async () => {
      stage = await openStage()
    })
    afterAll(() => stage.close())

    it.each(refusals)('$name', async ({ script, prepare, after, insideOnly }) => {
      const text = () => {
        stage.reset()
        prepare?.(stage)
        return script(stage)
      }
      const undo = () => after !== undefined && stage.outsideSandbox(after(stage))
      if (insideOnly === undefined) {
        const said = stage.outsideSandbox(text())
        undo()
        expect(could(said), `outside it said: ${said}`).toBe(true)
      }
      const { said, outcome } = await stage.w.once(text())
      undo()
      expect(outcome.kind).toBe('completed')
      expect(could(said), `inside it said: ${said}`).toBe(false)
    })
  })
}

export const inWork = ({ w }: Stage, name: string): string => join(w.work, name)
export type { SandboxWorld }
