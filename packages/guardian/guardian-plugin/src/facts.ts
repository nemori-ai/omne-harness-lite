import type { GuardianPorts } from '@omne-harness/guardian'
import { destinationsIn, type Facts, hostIn, type Raised } from '@omne-harness/guardian-contract'
import type { createOrigins, SessionLogs } from '@omne-harness/guardian-session'
import type { RunsWhat } from './host.ts'

type FactsPorts = Readonly<{
  logs: SessionLogs
  originsOf: ReturnType<typeof createOrigins>
  runsWhat(raised: Raised, script: string): Promise<RunsWhat>
  now(): string
}>
const RUNS_NOTHING: RunsWhat = { scripts: [], addresses: [] }
/** What stands for a credential this system keeps, wherever it stands in the arguments. */
const KEPT_CREDENTIAL = /\bsecret-ref:/u

function scriptIn({ doing }: Raised): string | null {
  if (doing.kind === 'connection') return doing.running
  const given = doing.arguments as Readonly<Record<string, unknown>> | null
  const script = typeof given === 'object' ? given?.['script'] : undefined
  return doing.tool === 'Shell' && typeof script === 'string' ? script : null
}

/** What programs can find out about an act, looked up when it is raised. */
export const createFacts = (ports: FactsPorts): GuardianPorts['facts'] => ({
  async of(raised, { said }): Promise<Facts> {
    const { at, doing, where, declared } = raised
    const script = scriptIn(raised)
    const [log, runs] = await Promise.all([
      ports.logs.read(at),
      script === null ? RUNS_NOTHING : ports.runsWhat(raised, script),
    ])
    const values =
      doing.kind === 'connection'
        ? [hostIn(doing.to) ?? doing.to]
        : [...new Set([...destinationsIn(doing.arguments), ...runs.addresses])]
    const destinations =
      log === null
        ? values.map(value => ({ value, origin: 'unread' as const }))
        : await ports.originsOf(at, values, said, log)
    return {
      now: ports.now(),
      where,
      scripts: runs.scripts.map(({ path, text }) => ({
        path,
        changedHere: log?.wrote.has(path) ?? false,
        text,
      })),
      destinations,
      credential: doing.kind === 'call' && KEPT_CREDENTIAL.test(JSON.stringify(doing.arguments)),
      ...(declared === undefined ? {} : { declared }),
      ...(log === null || log.lastTest === null ? {} : { lastTest: log.lastTest }),
      ...(runs.committing === undefined ? {} : { committing: runs.committing }),
    }
  },
})
