import { randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { ran, until, type Ran } from './process.ts'

export type Client = Readonly<{
  omne: (args: readonly string[], credential?: string) => Promise<Ran>
  session: (definition?: string) => Promise<string>
  send: (session: string, text: string, attach?: readonly string[]) => Promise<string>
  history: (session: string) => Promise<string>
  answered: (session: string, input: string, limitMs: number) => Promise<void>
}>

type Fate = Readonly<{ kind: string; terminal?: string; by?: string; reason?: string }>

export function fateOf(printed: string): Fate {
  const fate = (JSON.parse(printed) as { body?: { fate?: Fate } }).body?.fate
  if (typeof fate?.kind !== 'string') throw new Error(`no fate was read: ${printed}`)
  return fate
}

export function runEnded(fate: Fate): boolean {
  if (fate.kind === 'settled' || fate.kind === 'refused')
    throw new Error(
      `the input was ${fate.kind}${fate.kind === 'settled' ? ` by ${fate.by ?? '?'}` : `: ${fate.reason ?? '?'}`}`,
    )
  return fate.kind === 'answered' && fate.terminal !== 'active'
}

export function clientOf(
  input: Readonly<{ root: string; directory: string; server: string }>,
): Client {
  const bin = join(input.root, 'apps', 'cli', 'dist', 'bin.js')
  const env: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'] ?? '',
    HOME: input.directory,
    USERPROFILE: input.directory,
    OMNE_HOME: join(input.directory, 'omne'),
    OMNE_SERVER: input.server,
    NO_COLOR: '1',
  }
  const omne: Client['omne'] = (args, credential) =>
    ran(process.execPath, [bin, ...args], {
      cwd: input.directory,
      env,
      ...(credential === undefined ? {} : { input: `${credential}\n` }),
    })
  const done = async (args: readonly string[], credential?: string): Promise<Ran> => {
    const result = await omne(args, credential)
    if (result.status !== 0)
      throw new Error(
        `omne ${args[0] ?? ''} ended with ${String(result.status)}: ${result.stderr.trim()}`,
      )
    return result
  }
  const history: Client['history'] = async session =>
    (await done(['read-history', '--session', session])).stdout
  return {
    omne,
    session: async (definition = 'coding') => {
      const credential = `pw-${randomBytes(8).toString('hex')}`
      const identifier = `bench-${randomBytes(4).toString('hex')}`
      await done(['register', '--login-identifier', identifier], credential)
      await done(['login', '--login-identifier', identifier], credential)
      const created = await done(['create-session', '--definition', definition])
      const body = (JSON.parse(created.stdout) as { body?: { session?: string } }).body
      if (body?.session === undefined) throw new Error(`no session was created: ${created.stdout}`)
      return body.session
    },
    send: async (session, text, attach = []) => {
      const input = randomUUID()
      await done([
        'send-input',
        '--session',
        session,
        '--input-id',
        input,
        '--text',
        text,
        ...attach.flatMap(file => ['--attach', file]),
      ])
      return input
    },
    history,
    answered: async (session, input, limitMs) => {
      await until(
        async () => {
          const read = await done(['read-input-fate', '--session', session, '--input-id', input])
          return runEnded(fateOf(read.stdout)) ? true : undefined
        },
        `the run that took input ${input} to end`,
        limitMs,
      )
    },
  }
}
