import { spawn } from 'node:child_process'
import { launcherProgram } from './programs.ts'

const BOUND_MS = 5_000

export const listeningIn = (table: string): readonly number[] =>
  [...table.matchAll(/^tcp\S*\s+\d+\s+\d+\s+\S*\.(\d+)\s+\S+\s+LISTEN/gmu)].map(([, port]) =>
    Number(port),
  )

/** All that was printed until nobody holds the output any more; the program started may be long gone by then. */
const printedBy = (program: string, args: readonly string[]): Promise<string> =>
  new Promise(resolve => {
    const child = spawn(program, args, { env: {}, stdio: ['ignore', 'pipe', 'ignore'] })
    let table = ''
    const timer = setTimeout(() => child.stdout.destroy(), BOUND_MS)
    const end = () => {
      clearTimeout(timer)
      resolve(table)
    }
    child.stdout.on('data', (chunk: Buffer) => (table += chunk.toString('latin1')))
    child.stdout.once('close', end)
    child.once('error', end)
  })

async function printedApart(): Promise<string> {
  const launcher = await launcherProgram()
  return launcher.kind === 'ready' ? printedBy(launcher.path, ['-l']) : ''
}

export type ListeningReader = (known: number | null) => Promise<ReadonlySet<number> | undefined>

/** Who listens on this machine. The system gives an empty table, and no error, to a program with one that nobody signed
 *  above it; read from beside them it is whole. Undefined: not even then, told by a port known to be listened on. */
export function createListeningReader(): ListeningReader {
  let isApart = false
  return async known => {
    const isWhole = (ports: ReadonlySet<number>) =>
      known === null ? ports.size > 0 : ports.has(known)
    if (!isApart) {
      const ports = new Set(listeningIn(await printedBy('/usr/sbin/netstat', ['-anp', 'tcp'])))
      if (isWhole(ports)) return ports
    }
    const ports = new Set(listeningIn(await printedApart()))
    if (!isWhole(ports)) return undefined
    isApart = true
    return ports
  }
}
