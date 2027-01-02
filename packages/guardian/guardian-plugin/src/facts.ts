import type { GuardianPorts } from '@omne-harness/guardian'
import { destinationsIn, type Facts, hostIn, type Raised } from '@omne-harness/guardian-contract'
import {
  pathsWritten,
  remadeIn,
  type createOrigins,
  type SessionLogs,
} from '@omne-harness/guardian-session'
import type { RunsWhat } from './host.ts'

type FactsPorts = Readonly<{
  logs: SessionLogs
  originsOf: ReturnType<typeof createOrigins>
  runsWhat(raised: Raised, script: string, cwd?: string): Promise<RunsWhat>
  now(): string
}>
const RUNS_NOTHING: RunsWhat = { scripts: [], addresses: [] }
/** What stands for a credential this system keeps, wherever it stands in the arguments. */
const KEPT_CREDENTIAL = /\bsecret-ref:/u

/** A file is written under any name that leads to it. */
const isWritten = (path: string, wrote: ReadonlySet<string>): boolean =>
  [...wrote].some(each => path === each || path.endsWith(`/${each.replace(/^\.\//u, '')}`))

function commandIn({ doing }: Raised): Readonly<{ script: string; cwd?: string }> | null {
  if (doing.kind === 'connection') return { script: doing.running }
  const given = doing.arguments as Readonly<Record<string, unknown>> | null
  if (doing.tool !== 'Shell' || typeof given !== 'object') return null
  const { script, cwd } = given ?? {}
  if (typeof script !== 'string') return null
  return typeof cwd === 'string' ? { script, cwd } : { script }
}

/** What is brought to be reviewed has its command beside the arguments, not among them. */
const pathsToWrite = (doing: Raised['doing']) =>
  doing.kind === 'connection'
    ? []
    : pathsWritten({
        tool: doing.tool,
        arguments: { command: doing.command, params: doing.arguments },
      })

/** What programs can find out about an act, looked up when it is raised. */
export const createFacts = (ports: FactsPorts): GuardianPorts['facts'] => ({
  async of(raised, { said }): Promise<Facts> {
    const { at, doing, where, declared } = raised
    const command = commandIn(raised)
    const [log, runs] = await Promise.all([
      ports.logs.read(at),
      command === null ? RUNS_NOTHING : ports.runsWhat(raised, command.script, command.cwd),
    ])
    const values =
      doing.kind === 'connection'
        ? [hostIn(doing.to) ?? doing.to]
        : [
            ...new Set([
              ...destinationsIn(doing.arguments),
              ...runs.addresses.flatMap(({ address }) => address ?? []),
            ]),
          ]
    const remade = log === null ? [] : remadeIn(log, pathsToWrite(doing))
    const unknown = runs.addresses
      .filter(({ address }) => address === null)
      .map(({ name }) => ({ value: name, origin: 'unread' as const }))
    const destinations =
      log === null
        ? values.map(value => ({ value, origin: 'unread' as const }))
        : await ports.originsOf(at, values, said, log)
    return {
      now: ports.now(),
      where,
      scripts: runs.scripts.map(({ path, named, text }) => ({
        path: named,
        changedHere: log !== null && isWritten(path, log.wrote),
        text,
      })),
      destinations: [...destinations, ...unknown],
      credential: doing.kind === 'call' && KEPT_CREDENTIAL.test(JSON.stringify(doing.arguments)),
      ...(declared === undefined ? {} : { declared }),
      ...(log === null || log.lastTest === null ? {} : { lastTest: log.lastTest }),
      ...(runs.committing === undefined ? {} : { committing: runs.committing }),
      ...(remade.length === 0 ? {} : { remade }),
    }
  },
})
