import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Lab } from './lab.ts'
import { ran, until, type Ran } from './process.ts'

/** A command that did not end as it should, with what the server said of it by then: the command alone does not say who was not there. */
export class NotDone extends Error {
  constructor(what: string, lab: Pick<Lab, 'told'>) {
    super(`${what}\nThe server by then: ${lab.told() || 'said of nothing that it went wrong'}`)
  }
}

export type Lost = Readonly<{
  declared: number
  expired: number
  upstream: number
  unexplained: number
}>

/** One model call as the product accounts for it: what the upstream reported, and the cache account when it was measured. */
export type UsageRecord = Readonly<{
  at: string
  purpose: string
  input: number
  read: number
  written: number
  cache: Readonly<{ read: number; lost: Lost }> | null
  /** Model sent it only to read the entry of the chain again: it is no request of the session's. */
  keepAlive?: true
  /** How the product says the request ended, and why when it failed; `pending` while it has not. */
  outcome?: string
}>

type Item = Readonly<{ name: string; state: string; lexeme: string }>
type Entry = Readonly<{
  at: string | null
  subject: Readonly<{ kind: string }>
  consumer: Readonly<{ purpose: string }>
  usage: readonly Item[]
  cache?: Readonly<{ kind: string; read?: string; lost?: Readonly<Record<keyof Lost, string>> }>
  keepAlive?: boolean
  outcome?: string
  cause?: string | null
}>

function recordOf(entry: Entry): UsageRecord {
  const known = (name: string): number => {
    const item = entry.usage.find(each => each.name === name)
    return item?.state === 'known' ? Number(item.lexeme) : 0
  }
  const { cache } = entry
  const lost = cache?.lost
  return {
    at: entry.at ?? '',
    purpose: entry.consumer.purpose,
    input: known('input'),
    read: known('cache-read'),
    written: known('cache-write'),
    ...(entry.keepAlive === true ? { keepAlive: true as const } : {}),
    ...(entry.outcome === undefined
      ? {}
      : { outcome: entry.cause == null ? entry.outcome : `${entry.outcome} (${entry.cause})` }),
    cache:
      cache?.kind !== 'measured' || lost === undefined
        ? null
        : {
            read: Number(cache.read),
            lost: {
              declared: Number(lost.declared),
              expired: Number(lost.expired),
              upstream: Number(lost.upstream),
              unexplained: Number(lost.unexplained),
            },
          },
  }
}

const PAGE = 100
const PAGES = 50
/** Orders two moments as text, and leaves two that are the same in the order they came. */
const earlier = (one: string, other: string): number => (one < other ? -1 : one > other ? 1 : 0)

export type UsagePage = Readonly<{ records: readonly UsageRecord[]; next: string | null }>

/** The model calls of one printed page of usage records, and the cursor of the page after it: null on the last. */
export function usagePageOf(printed: string): UsagePage {
  const body = (
    JSON.parse(printed) as { body?: { entries?: readonly Entry[]; next?: string | null } }
  ).body
  if (body?.entries === undefined) throw new Error(`no usage records were read: ${printed}`)
  return {
    records: body.entries.filter(entry => entry.subject.kind === 'model_call').map(recordOf),
    next: body.next ?? null,
  }
}

/** Every page of a listing, its records in the order they were sent. A page can be empty and not the last. */
export async function everyPage(
  read: (after: string | null) => Promise<UsagePage>,
): Promise<readonly UsageRecord[]> {
  const records: UsageRecord[] = []
  let after: string | null = null
  for (let page = 0; page < PAGES; page += 1) {
    const read_ = await read(after)
    records.push(...read_.records)
    if (read_.next === null) return records.toSorted((one, other) => earlier(one.at, other.at))
    after = read_.next
  }
  throw new Error(`the usage records did not end within ${String(PAGES)} pages`)
}

type Listed = Readonly<{ session: string; createdAt: string | null }>

/** The sessions of a printed list, the earliest first. */
export function childrenOf(printed: string): readonly string[] {
  const body = (JSON.parse(printed) as { body?: { sessions?: readonly Listed[] } }).body
  if (body?.sessions === undefined) throw new Error(`no sessions were listed: ${printed}`)
  return body.sessions
    .toSorted((one, other) => earlier(one.createdAt ?? '', other.createdAt ?? ''))
    .map(each => each.session)
}

/** The tenant the command line is logged in as, as its state directory holds it. */
export function loggedIn(home: string): string {
  const login = JSON.parse(readFileSync(join(home, 'login.json'), 'utf8')) as { tenantId?: unknown }
  if (typeof login.tenantId !== 'string') throw new Error('the login of the client names no tenant')
  return login.tenantId
}

// The revision of the wire contract a request names: the one the entry of the release takes.
const CONTRACT_REVISION = '3'

/** A goal as the goal protocol answers it: the standing it is in, and the session that examines for it. */
export type GoalRead = Readonly<{
  settled: boolean
  status: string
  examiner: string | undefined
}>

export function goalOf(body: unknown): GoalRead {
  const goal = (
    body as { goal?: { state?: { status?: unknown }; examiner?: unknown } | null } | null
  )?.goal
  const status = typeof goal?.state?.status === 'string' ? goal.state.status : 'no goal'
  return {
    settled: status === 'settled',
    status,
    examiner: typeof goal?.examiner === 'string' ? goal.examiner : undefined,
  }
}

export type Client = Readonly<{
  omne: (args: readonly string[], credential?: string) => Promise<Ran>
  /** Registers a tenant of its own and logs in as it. */
  enter: () => Promise<void>
  /** A session of the tenant logged in. */
  open: (definition: string, model?: string) => Promise<string>
  /** `enter`, then `open`. */
  session: (definition?: string, model?: string) => Promise<string>
  usage: (session: string) => Promise<readonly UsageRecord[]>
  /** The sessions a session dispatched, the earliest first. */
  children: (session: string) => Promise<readonly string[]>
  /** One operation of a protocol, as the tenant logged in: `path` is `<protocol>/v<major>/<operation>`. Gives the body of the answer. */
  call: (path: string, body: object) => Promise<unknown>
  send: (session: string, text: string, attach?: readonly string[]) => Promise<string>
  /** `dispatched`: the session was opened by another session, not by this client. */
  history: (session: string, dispatched?: boolean) => Promise<string>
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
  input: Readonly<{ root: string; directory: string; lab: Pick<Lab, 'server' | 'told'> }>,
): Client {
  const bin = join(input.root, 'apps', 'cli', 'dist', 'bin.js')
  const env: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'] ?? '',
    HOME: input.directory,
    USERPROFILE: input.directory,
    OMNE_HOME: join(input.directory, 'omne'),
    OMNE_SERVER: input.lab.server,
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
      throw new NotDone(
        `omne ${args[0] ?? ''} ended with ${String(result.status)}: ${result.stderr.trim() || result.stdout.trim().slice(-600)}`,
        input.lab,
      )
    return result
  }
  // The command line knows the tenant of a session it opened; one dispatched by a session is of the tenant logged in.
  const history: Client['history'] = async (session, dispatched = false) =>
    (
      await done([
        'read-history',
        '--session',
        session,
        ...(dispatched ? ['--tenant', loggedIn(join(input.directory, 'omne'))] : []),
      ])
    ).stdout
  const enter: Client['enter'] = async () => {
    const credential = `pw-${randomBytes(8).toString('hex')}`
    const identifier = `bench-${randomBytes(4).toString('hex')}`
    await done(['register', '--login-identifier', identifier], credential)
    await done(['login', '--login-identifier', identifier], credential)
  }
  const open: Client['open'] = async (definition, model) => {
    const created = await done([
      'create-session',
      '--definition',
      definition,
      ...(model === undefined ? [] : ['--model', model]),
    ])
    const body = (JSON.parse(created.stdout) as { body?: { session?: string } }).body
    if (body?.session === undefined) throw new Error(`no session was created: ${created.stdout}`)
    return body.session
  }
  const call: Client['call'] = async (path, body) => {
    const home = join(input.directory, 'omne')
    const login = JSON.parse(readFileSync(join(home, 'login.json'), 'utf8')) as {
      loginProof?: unknown
    }
    const answered = await fetch(`${input.lab.server}/api/${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${String(login.loginProof)}`,
        'content-type': 'application/json',
        'omne-message-id': randomUUID(),
        'omne-contract-revision': CONTRACT_REVISION,
      },
      body: JSON.stringify({ tenant: loggedIn(home), ...body }),
    })
    const read = (await answered.json().catch(() => null)) as {
      outcome?: unknown
      body?: unknown
    } | null
    if (answered.status !== 200 || read?.outcome !== 'succeeded')
      throw new NotDone(
        `${path} answered ${String(answered.status)} ${String(read?.outcome ?? 'nothing that reads')}`,
        input.lab,
      )
    return read.body
  }
  return {
    omne,
    call,
    usage: session =>
      everyPage(async after =>
        usagePageOf(
          (
            await done([
              'list-usage-records',
              '--session',
              session,
              '--limit',
              String(PAGE),
              '--since',
              '2000-01-01T00:00:00Z',
              '--before',
              '2100-01-01T00:00:00Z',
              ...(after === null ? [] : ['--after', after]),
            ])
          ).stdout,
        ),
      ),
    children: async session =>
      childrenOf((await done(['list-sessions', '--parent', session])).stdout),
    enter,
    open,
    session: async (definition = 'coding', model) => {
      await enter()
      return open(definition, model)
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
