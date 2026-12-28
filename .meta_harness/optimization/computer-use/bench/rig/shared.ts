import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { LackingSchema, TaskSchema, type Lacking, type Task } from '../src/task.ts'

export const BASES = {
  mac27: process.env['COMPUTER_BENCH_MAC27'] ?? 'bench',
  omni15: process.env['COMPUTER_BENCH_OMNI15'] ?? 'omni',
} as const

export const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'))

export type Laid = Readonly<{ beside: string; task: Task | Lacking }>
/** Every task below `directory`, in the order of its files. */
export const tasksIn = (directory: string): readonly Laid[] =>
  readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter(name => name.endsWith('.task.json'))
    .toSorted()
    .map(name => {
      const said = readJson(join(directory, name))
      const lacking = LackingSchema.safeParse(said)
      return {
        beside: dirname(join(directory, name)),
        task: lacking.success ? lacking.data : TaskSchema.parse(said),
      }
    })

/** The key stays on this machine: it is read from the main checkout, where it is kept out of Git. */
export function key(): string {
  const git = ['rev-parse', '--path-format=absolute', '--git-common-dir']
  const common = spawnSync('git', git, { cwd: import.meta.dirname, encoding: 'utf8' }).stdout.trim()
  const file = join(dirname(common), '.env')
  const found = existsSync(file)
    ? /^OPENROUTER_API_KEY\s*=\s*(.+)$/mu.exec(readFileSync(file, 'utf8'))
    : null
  if (found === null) throw new Error(`no key in ${file.replace(homedir(), '~')}`)
  return found[1]!.trim().replaceAll(/^["']|["']$/gu, '')
}

/** So many at a time, each as soon as one before it is done. */
export async function beside<T>(
  many: number,
  all: readonly T[],
  each: (one: T) => Promise<void>,
): Promise<void> {
  const queue = [...all]
  const line = async (): Promise<void> => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) await each(next)
  }
  await Promise.all(Array.from({ length: many }, line))
}
