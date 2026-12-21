import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { resolveLocations } from './locations.ts'
import { readServerIdentity } from './version-command.ts'

/** The file in the state directory that holds how the last `serve` of that directory came up and ended. */
export const START_OUTCOME_FILE = 'start-outcome.json'

const outcomeSchema = z.object({
  outcome: z.enum(['starting', 'serving', 'refused', 'stopped', 'failed']),
  at: z.string(),
  pid: z.number(),
  program: z.string(),
  commit: z.string().optional(),
  version: z.string().optional(),
  distribution: z.string().optional(),
  port: z.number().optional(),
  detail: z.string().optional(),
  exitCode: z.number().optional(),
})

export type StartOutcome = z.infer<typeof outcomeSchema>
export type OutcomeOf = Pick<StartOutcome, 'outcome'> &
  Partial<Pick<StartOutcome, 'detail' | 'exitCode' | 'port' | 'distribution'>>

/** What every record of this process says about itself: when, which process, which build. */
function processOf(): Pick<StartOutcome, 'at' | 'pid' | 'program' | 'commit' | 'version'> {
  const identity = readServerIdentity()
  return {
    at: new Date().toISOString(),
    pid: process.pid,
    program: process.argv[1] ?? '',
    ...(identity === undefined ? {} : { commit: identity.commit, version: identity.version }),
  }
}

/**
 * Records how this `serve` stands now, replacing the record of the last one. Best effort: a state
 * directory it cannot write keeps the process serving, and the status then says it does not know.
 */
export function writeStartOutcome(stateDir: string, outcome: OutcomeOf): void {
  const file = join(stateDir, START_OUTCOME_FILE)
  const temporary = `${file}.${String(process.pid)}.tmp`
  try {
    writeFileSync(temporary, `${JSON.stringify({ ...processOf(), ...outcome })}\n`, { mode: 0o600 })
    renameSync(temporary, file)
  } catch {
    // The record is for the status; the serve does not stop for it.
  }
}

export function readStartOutcome(stateDir: string): StartOutcome | undefined {
  try {
    const parsed = outcomeSchema.safeParse(
      JSON.parse(readFileSync(join(stateDir, START_OUTCOME_FILE), 'utf8')),
    )
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * The state directory a refused `serve` line would have used: the one it names, else this machine's
 * own. Undefined when there is none yet, as before the first `setup`, so nothing is created for it.
 */
export function stateDirOfLine(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
): string | undefined {
  const at = argv.indexOf('--state-root')
  const named =
    at >= 0 ? argv[at + 1] : argv.find(arg => arg.startsWith('--state-root='))?.slice(13)
  if (named !== undefined) return isDirectory(named) ? named : undefined
  const located = resolveLocations({ platform: process.platform, env, home: homedir() })
  if (located.kind !== 'located') return undefined
  return existsSync(located.locations.stateDir) ? located.locations.stateDir : undefined
}
