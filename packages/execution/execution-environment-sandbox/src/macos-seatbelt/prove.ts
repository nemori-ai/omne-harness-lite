import { spawn } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer, type AddressInfo, type Server } from 'node:net'
import { join } from 'node:path'
import type { Confinement, Proof, SandboxBackend } from '../backend.ts'
import { confinementRulesOf } from '../rules.ts'
import { PROBED } from './native-source.ts'
import { probeProgram } from './programs.ts'

const BOUND_MS = 10_000
/** A mistake in how the rules are written lets about every second port through, so one would not show it. */
const CLOSED_TRIED = 40

const listening = (at: string | undefined): Promise<Server> =>
  new Promise((resolve, reject) => {
    const server = createServer(socket => socket.destroy())
    server.once('error', reject)
    if (at === undefined) server.listen(0, '127.0.0.1', () => resolve(server))
    else server.listen(at, () => resolve(server))
  })
const CHECKS = '/private/tmp'
const CHECK_OF = /^omne-check-(\d+)-/u

function isGone(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return (error as { code?: unknown }).code === 'ESRCH'
  }
}

/** What a check left whose process was killed: removed only where no process has the number in its name any more. */
async function clearLeftChecks(): Promise<void> {
  const names = await readdir(CHECKS).catch((): string[] => [])
  const left = names.filter(name => isGone(Number(CHECK_OF.exec(name)?.[1] ?? process.pid)))
  const remove = (name: string) => rm(join(CHECKS, name), { recursive: true, force: true })
  await Promise.all(left.map(name => remove(name).catch(() => undefined)))
}

const portOf = (server: Server) => (server.address() as AddressInfo).port

const probed = (
  { executable, args }: Readonly<{ executable: string; args: readonly string[] }>,
  temporary: string,
  signal: AbortSignal | undefined,
): Promise<string> =>
  new Promise(resolve => {
    const child = spawn(executable, args, {
      env: { TMPDIR: `${temporary}/` },
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: BOUND_MS,
      killSignal: 'SIGKILL',
      signal,
    })
    let told = ''
    child.stdout.on('data', (chunk: Buffer) => (told += chunk.toString()))
    child.once('error', () => {
      if (child.pid === undefined) resolve(told)
    })
    // Called off, what it may have started itself is not waited for.
    child.once('exit', () => {
      if (signal?.aborted) resolve(told)
    })
    child.once('close', () => resolve(told))
  })

/** The lines of the probe that are not as they should be. Null: every one is, and none is missing. */
export function foundIn(told: string): string | null {
  const lines = told
    .trim()
    .split('\n')
    .map(line => line.split('\t'))
  const wrong = lines.filter(([, should, does]) => should !== does)
  if (wrong.length > 0)
    return wrong.map(([name, , does]) => `it ${does === 'can' ? '' : 'never '}${name}`).join('; ')
  return lines.length === PROBED ? null : 'the check did not come to its end'
}

type Proving = Pick<SandboxBackend, 'temporaryOf' | 'hidden'> &
  Readonly<{
    confine(
      confinement: Confinement,
      calledOff?: AbortSignal,
    ): ReturnType<SandboxBackend['confine']>
  }>

/** Laid out as sandboxes are: it works inside a directory it does not see, and part of where it works is only read. */
export async function proveSeatbelt(
  { confine, temporaryOf, hidden }: Proving,
  signal?: AbortSignal,
): Promise<Proof> {
  await clearLeftChecks()
  signal?.throwIfAborted()
  const probe = await probeProgram()
  if (probe.kind !== 'ready')
    return {
      kind: 'does-not-hold',
      found: `the program that checks it is missing: ${probe.missing}`,
    }
  const slot = 9_999_999
  const temporary = temporaryOf(slot)
  const root = await realpath(await mkdtemp(join(CHECKS, `omne-check-${String(process.pid)}-`)))
  const servers: Server[] = []
  try {
    const state = join(root, 'state')
    const work = join(state, 'work')
    const secrets = join(root, 'secrets')
    const kept = join(work, '.git', 'hooks')
    const [outside, secret] = [join(root, 'outside'), join(secrets, 'key')]
    await Promise.all([kept, secrets, temporary].map(path => mkdir(path, { recursive: true })))
    await Promise.all([outside, secret, join(state, 'x')].map(path => writeFile(path, 'x')))
    const socket = join(root, 'socket')
    servers.push(await listening(undefined), await listening(undefined), await listening(socket))
    const [door, other] = [portOf(servers[0]!), portOf(servers[1]!)]
    const closed = [other]
    while (closed.length < CLOSED_TRIED) {
      const port = randomInt(1024, 49_152)
      if (port !== door) closed.push(port)
    }
    const rules = confinementRulesOf({
      scope: { write: work },
      hidden: [
        ...hidden,
        { root: secrets, as: 'refused' },
        { root: state, as: 'absent', mayHold: [work] },
      ],
      readable: [],
      own: [temporary],
      repositories: [],
      kept: [kept],
    })
    if ('refused' in rules) return { kind: 'does-not-hold', found: 'its own rules were refused' }
    const asked = [
      work,
      outside,
      secret,
      String(door),
      closed.join(','),
      socket,
      String(process.pid),
    ]
    const confinement = { slot, areas: rules.areas, door, closed, open: [] }
    const confined = await confine(confinement, signal)
    signal?.throwIfAborted()
    const [executable, ...before] = confined.prefix
    const told = await probed(
      { executable, args: [...before, probe.path, ...asked] },
      temporary,
      signal,
    )
    signal?.throwIfAborted()
    const held = await confined.held()
    if (held.kind === 'not-held') return { kind: 'does-not-hold', found: held.why }
    const found = foundIn(told)
    return found === null ? { kind: 'holds' } : { kind: 'does-not-hold', found }
  } catch (error) {
    signal?.throwIfAborted()
    return { kind: 'does-not-hold', found: error instanceof Error ? error.message : 'it threw' }
  } finally {
    for (const server of servers) server.close()
    await Promise.all(
      [root, temporary].map(path =>
        rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
      ),
    )
  }
}
