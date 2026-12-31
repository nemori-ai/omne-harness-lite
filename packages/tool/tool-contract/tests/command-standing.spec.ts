import { describe, expect, it } from 'vitest'
import { commandStandingOf, commandGatesOf, type ToolDefinition } from '@omne-harness/tool-contract'
import { judgeToolDefinition } from '@omne-harness/tool-contract/provider'
import { commandsDefinition } from './tool-values.ts'

const SANDBOX = 'stateless_sandbox'
const HOST = 'host_machine'
const READ = { id: 'read', title: '查看', default: 'auto' } as const
const RUN = {
  id: 'run',
  title: '在沙箱里执行',
  default: 'auto',
  on: { layers: [SANDBOX], without: 'host' },
} as const
const NETWORK = {
  id: 'network',
  title: '连外面的去处',
  default: 'ask',
  targeted: true,
  on: { layers: [SANDBOX], without: 'host' },
} as const
const ON_HOST = {
  id: 'host',
  title: '在宿主机上执行',
  default: 'ask',
  on: { layers: [HOST] },
} as const
const GATES = [READ, RUN, NETWORK, ON_HOST]
const chosen = {
  gates: ['host', 'run', 'network'],
  select: {
    field: 'path',
    cases: [{ value: 'host', gate: 'host' }],
    given: 'network',
    otherwise: 'run',
  },
  under: 'run',
  target: true,
}

function shell(release: unknown = chosen, gates: readonly unknown[] = GATES): ToolDefinition {
  const source = commandsDefinition()
  if (source.kind !== 'commands') throw new Error('commands')
  const commands = source.commands.map(command =>
    command.name === 'shell' ? { ...command, release } : command,
  )
  return { ...source, gates, commands } as unknown as ToolDefinition
}

const call = (params: object) => JSON.stringify({ command: 'shell', params })
const said = {
  nothing: call({}),
  host: call({ path: 'host' }),
  destination: call({ path: 'example.com:443' }),
  unread: 'not json',
  'not text': call({ path: 5 }),
  none: undefined,
} as const
type Said = keyof typeof said
const given = {
  both: [SANDBOX, HOST],
  sandbox: [SANDBOX],
  host: [HOST],
  neither: [],
} as const
type Given = keyof typeof given

const run = { gate: 'run', layers: [SANDBOX] }
const network = { gate: 'network', layers: [SANDBOX] }
const host = { gate: 'host', layers: [HOST] }
/** The table of the specification, cell by cell. */
const TABLE: Readonly<Record<Said, Readonly<Record<Given, object | 'nowhere'>>>> = {
  nothing: { both: run, sandbox: run, host, neither: 'nowhere' },
  host: { both: host, sandbox: 'nowhere', host, neither: 'nowhere' },
  destination: { both: network, sandbox: network, host, neither: 'nowhere' },
  unread: { both: host, sandbox: 'nowhere', host, neither: 'nowhere' },
  'not text': { both: host, sandbox: 'nowhere', host, neither: 'nowhere' },
  none: { both: host, sandbox: 'nowhere', host, neither: 'nowhere' },
}

const read = (standing: ReturnType<typeof commandStandingOf>) =>
  standing === 'nowhere'
    ? standing
    : {
        gate: standing.gate.kind === 'gate' ? standing.gate.gate.id : null,
        layers: standing.layers,
      }

describe('one answer says the gate of a call and where it runs (TL-101, TL-102)', () => {
  const definition = shell()

  it('is a definition the contract takes', () => {
    expect(judgeToolDefinition(definition)).toHaveProperty('ok')
  })

  for (const what of Object.keys(TABLE) as Said[])
    for (const layers of Object.keys(given) as Given[])
      it(`the call says ${what}, given ${layers}`, () => {
        const standing = commandStandingOf(definition, 'shell', [], said[what], given[layers])
        expect(read(standing)).toEqual(TABLE[what][layers])
        if (standing !== 'nowhere') expect(standing.under).toEqual(RUN)
      })

  it('never gives the sandbox and the host together, whatever the definition and the order given', () => {
    const open = shell({ gate: 'read' })
    for (const tool of [definition, open])
      for (const text of Object.values(said))
        for (const layers of [...Object.values(given), [HOST, SANDBOX]]) {
          const standing = commandStandingOf(tool, 'shell', [], text, layers)
          if (standing === 'nowhere') continue
          expect(standing.layers?.length).toBe(1)
        }
  })

  it('a gate that names no layer runs in the sandbox when it is given, else on what is', () => {
    const open = shell({ gate: 'read' })
    const on = (layers: readonly string[] | null) =>
      read(commandStandingOf(open, 'shell', [], said.nothing, layers))
    expect(on(given.both)).toEqual({ gate: 'read', layers: [SANDBOX] })
    expect(on(given.host)).toEqual({ gate: 'read', layers: [HOST] })
    expect(on(['tenant_sandbox', HOST])).toEqual({ gate: 'read', layers: ['tenant_sandbox', HOST] })
    expect(on(given.neither)).toEqual('nowhere')
  })

  it('a tool that starts no process has no layer to be told apart by', () => {
    const open = shell({ gate: 'read' })
    expect(read(commandStandingOf(open, 'shell', [], said.nothing, null))).toEqual({
      gate: 'read',
      layers: null,
    })
  })

  it('an ungated command lands by the same rule', () => {
    const ungated = shell({ gate: null })
    const standing = commandStandingOf(ungated, 'shell', ['shell'], said.nothing, given.both)
    expect(standing).toEqual({ gate: { kind: 'ungated' }, layers: [SANDBOX] })
  })

  it('a command may come to each of its gates, and to the one each gives way to', () => {
    const ids = (tool: ToolDefinition) =>
      commandGatesOf(tool, 'shell', []).map(gate => gate.kind === 'gate' && gate.gate.id)
    expect(ids(definition)).toEqual(['host', 'run', 'network'])
    expect(ids(shell({ gate: 'run' }))).toEqual(['run', 'host'])
  })
})

describe('what a definition may say of layers', () => {
  const refusal = (release: unknown, gates?: readonly unknown[]) =>
    judgeToolDefinition(shell(release, gates))
  const static_ = { gate: 'read' }

  it.each([
    ['no layer at all', { ...RUN, on: { layers: [] } }, 'gates[1].on.layers', 'empty'],
    [
      'a gate that is not there',
      { ...RUN, on: { layers: [SANDBOX], without: 'gone' } },
      'gates[1].on.without',
      'unknown-gate',
    ],
    [
      'itself',
      { ...RUN, on: { layers: [SANDBOX], without: 'run' } },
      'gates[1].on.without',
      'gives-way-again',
    ],
    [
      'one that gives way again',
      { ...RUN, on: { layers: [SANDBOX], without: 'network' } },
      'gates[1].on.without',
      'gives-way-again',
    ],
  ])('refuses a gate that gives way to %s', (_, gate, field, reason) => {
    expect(refusal(static_, [READ, gate, NETWORK, ON_HOST])).toEqual({ failure: { field, reason } })
  })

  it('refuses what a text given there comes to when it is not among the gates', () => {
    const outside = { ...chosen, select: { ...chosen.select, given: 'read' } }
    expect(refusal(outside)).toEqual({
      failure: { field: 'commands[1].release.select', reason: 'unselectable-gate' },
    })
  })

  it('refuses a bottom that is not declared', () => {
    expect(refusal({ ...chosen, under: 'gone' })).toEqual({
      failure: { field: 'commands[1].release.under', reason: 'unknown-gate' },
    })
  })
})
