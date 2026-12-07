import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { ended, until } from './process.ts'

export type Flooded = Readonly<{
  calls: number
  refused: number
  reasons: Readonly<Record<string, number>>
}>

export type Flood = Readonly<{ stop: () => Promise<Flooded> }>

const FLOWING_MS = 120_000
const READS = fileURLToPath(
  new URL(
    import.meta.url.endsWith('.ts') ? './flood-reads.ts' : './flood-reads.js',
    import.meta.url,
  ),
)

export async function flood(
  input: Readonly<{ home: string; server: string; session: string; concurrency: number }>,
): Promise<Flood> {
  const child = spawn(
    process.execPath,
    [
      ...process.execArgv,
      READS,
      input.home,
      input.server,
      input.session,
      String(input.concurrency),
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  )
  let out = ''
  let err = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk))
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err += chunk))
  child.stdin.on('error', () => {})
  const lineWith = (key: string): Record<string, unknown> | undefined => {
    if (child.exitCode !== null && child.exitCode !== 0)
      throw new Error(`the flood ended with ${String(child.exitCode)}: ${err.trim().slice(-2000)}`)
    const line = out.split('\n').find(text => text.startsWith(`{"${key}"`))
    return line === undefined ? undefined : (JSON.parse(line) as Record<string, unknown>)
  }
  await until(() => lineWith('flowing'), 'the flood to flow', FLOWING_MS)
  return {
    stop: async () => {
      child.stdin.end()
      await ended(child)
      const tally = lineWith('calls')
      if (tally === undefined)
        throw new Error(`the flood left no tally: ${err.trim().slice(-2000)}`)
      return tally as Flooded
    },
  }
}
