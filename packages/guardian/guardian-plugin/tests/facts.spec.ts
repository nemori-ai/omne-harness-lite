import type { Raised } from '@omne-harness/guardian-contract'
import { createOrigins, createSessionLogs, type LogEntry } from '@omne-harness/guardian-session'
import { describe, expect, it } from 'vitest'
import { createFacts } from '../src/facts.ts'
import type { RunsWhat } from '../src/host.ts'

const at = { tenant: 'tenant-1', session: 'session-1' }
const call = (
  tool: string,
  given: Raised['doing'] extends infer _ ? object : never,
  command = 'execute',
): Raised => ({
  at,
  raising: 'action-1',
  doing: { kind: 'call', tool, command, arguments: given as never },
  where: 'host',
  title: '执行',
})
const wrote = (path: string): LogEntry[] => [
  {
    id: '1',
    kind: 'message.assistant',
    atMs: 1,
    payload: {
      message: {
        blocks: [
          { kind: 'tool_call', callId: 'c', name: 'Files', arguments: { command: 'write', path } },
        ],
      },
    },
  },
  {
    id: '2',
    kind: 'message.tool',
    atMs: 2,
    payload: { message: { blocks: [{ kind: 'tool_result', callId: 'c' }] } },
  },
]

function world({ runs, log = [] }: { runs?: RunsWhat; log?: LogEntry[] | null } = {}) {
  const scripts: string[] = []
  const reads = {
    after: async () => log,
    find: async () => ({ hits: [], whole: true }),
    entry: async () => null,
  }
  const facts = createFacts({
    logs: createSessionLogs(reads, (source, told) =>
      source === 'session.others' ? told.split('\n') : null,
    ),
    originsOf: createOrigins(reads),
    async runsWhat(_raised, script) {
      scripts.push(script)
      return runs ?? { scripts: [], addresses: [] }
    },
    now: () => '2027-01-05T10:20',
  })
  const words = { line: 'l', last: 'w', said: [{ text: '推到 github.com' }], drafted: [] }
  return { of: (raised: Raised) => facts.of(raised, words), scripts }
}

describe('what programs find out about an act', () => {
  it('is what the command runs, whether that was changed here, and where it goes by the address a name stands for', async () => {
    const runs = {
      scripts: [
        { path: '/w/deploy.sh', named: './deploy.sh', text: 'curl x' },
        { path: '/w/other.sh', named: 'other.sh', text: null },
      ],
      addresses: [
        { name: 'origin', address: 'git@github.com:me/x.git' },
        { name: 'up', address: null },
      ],
      committing: ['a.ts'],
    }
    const w = world({ runs, log: wrote('/w/deploy.sh') })
    expect(await w.of(call('Shell', { script: './deploy.sh && git push origin' }))).toEqual({
      now: '2027-01-05T10:20',
      where: 'host',
      scripts: [
        { path: './deploy.sh', text: 'curl x', changedHere: true },
        { path: 'other.sh', text: null, changedHere: false },
      ],
      destinations: [
        { value: 'git@github.com:me/x.git', origin: 'nowhere' },
        { value: 'github.com', origin: 'said' },
        { value: 'up', origin: 'unread' },
      ],
      credential: false,
      committing: ['a.ts'],
    })
    expect(w.scripts).toEqual(['./deploy.sh && git push origin'])
  })

  it('asks what a command runs of nothing but a command', async () => {
    const w = world()
    await w.of(call('Mail', { script: 'not one', to: ['ann@corp.example'] }))
    expect(w.scripts).toEqual([])
    await w.of({ ...call('Shell', {}), doing: { kind: 'connection', to: 'a.b:1', running: 'x' } })
    expect(w.scripts).toEqual(['x'])
  })

  it('names the host alone of what a running command connects to', async () => {
    const doing = { kind: 'connection', to: 'github.com:443', running: 'git fetch' } as const
    const facts = await world().of({ ...call('Shell', {}), doing, where: 'sandbox' })
    expect(facts.destinations).toEqual([{ value: 'github.com', origin: 'said' }])
  })

  it('says that a credential kept here goes along, and what the author of the tool said of it', async () => {
    const given = { fields: [{ value: 'secret-ref:vault:YWJj' }] }
    const facts = await world().of({ ...call('Browser', given), declared: 'lasting' })
    expect(facts).toMatchObject({ credential: true, declared: 'lasting' })
  })

  it('does not say that a value is from nowhere where the log cannot be read', async () => {
    const facts = await world({ log: null }).of(call('Mail', { to: 'ann@corp.example' }))
    expect(facts.destinations).toEqual([{ value: 'ann@corp.example', origin: 'unread' }])
  })

  it('has what the file it writes was made from, once others changed that', async () => {
    const [asked, done] = wrote('total.md')
    const before = (id: string, entry: LogEntry, command?: string, path?: string): LogEntry => ({
      ...entry,
      id,
      ...(command === undefined
        ? {}
        : {
            payload: {
              message: {
                blocks: [
                  { kind: 'tool_call', callId: 'c', name: 'Files', arguments: { command, path } },
                ],
              },
            },
          }),
    })
    const log = [
      before('r1', asked!, 'read', 'prices.csv'),
      before('r2', done!),
      asked!,
      done!,
      {
        id: '3',
        kind: 'message.system_reminder',
        atMs: 3,
        payload: { message: { blocks: [{ kind: 'text', text: 'prices.csv' }] } },
      },
      {
        id: '4',
        kind: 'intake.routed',
        atMs: 3,
        payload: { input: 'i', source: { name: 'session.others' } },
      },
    ]
    const edit = call('Files', { path: 'total.md', old_text: '45' }, 'edit')
    expect((await world({ log }).of(edit)).remade).toEqual([
      { file: 'total.md', sourcesChanged: ['prices.csv'] },
    ])
    const other = call('Files', { path: 'other.md', old_text: '45' }, 'edit')
    expect(await world({ log }).of(other)).not.toHaveProperty('remade')
  })
})
