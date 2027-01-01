import { describe, expect, it } from 'vitest'
import {
  REACH_GATE,
  commandGatesOf,
  commandStandingOf,
  reachGateOf,
  toolGatesOf,
  type ToolDefinition,
} from '@omne-harness/tool-contract'
import {
  defineCommandTool,
  defineToolOperation,
  judgeToolDefinition,
} from '@omne-harness/tool-contract/provider'
import {
  commandsDefinition,
  declaration,
  functionDefinition,
  ordinaryAuthor,
  ordinaryReturns,
  parameters,
} from './tool-values.ts'

type Commands = Extract<ToolDefinition, { kind: 'commands' }>

const READ = { id: 'read', title: '读', default: 'auto' } as const
const WRITE = { id: 'write', title: '写', default: 'ask' } as const

function gateOf(
  definition: ToolDefinition,
  command: string | null,
  named: readonly string[],
  text?: string,
) {
  const standing = commandStandingOf(definition, command, named, text, null)
  return standing === 'nowhere' ? standing : standing.gate
}

function gated(gates: unknown, releases: readonly unknown[]): Commands {
  const source = commandsDefinition()
  if (source.kind !== 'commands') throw new Error('commands')
  return {
    ...source,
    ...(gates === undefined ? {} : { gates }),
    commands: source.commands.map((command, index) =>
      releases[index] === undefined ? command : { ...command, release: releases[index] },
    ),
  } as unknown as Commands
}

function operation() {
  const defined = defineToolOperation({
    parameters: { kind: 'declared', value: parameters() },
    returns: ordinaryReturns,
    author: ordinaryAuthor(),
  })
  if (!('ok' in defined)) throw new Error(defined.failure.field)
  return defined.ok
}

function implemented(gates: unknown, read: unknown, run: unknown) {
  return defineCommandTool({
    encoding: 'wrapped',
    implementation: declaration(),
    ...(gates === undefined ? {} : { gates: gates as never }),
    commands: {
      read: {
        summary: 'Read a file.',
        operation: operation(),
        ...(read === undefined ? {} : { release: read as never }),
      },
      run: {
        summary: 'Run once.',
        operation: operation(),
        ...(run === undefined ? {} : { release: run as never }),
      },
    },
  })
}

describe('a tool declares its gates and the gate of each command', () => {
  it('keeps declared gates and each command release in the facts it registers', () => {
    const made = implemented([READ, WRITE], { gate: 'read' }, { gate: 'write' })
    if (!('ok' in made)) throw new Error(made.failure.field)
    const shape = made.ok.facts.implements
    if (shape.kind !== 'commands') throw new Error('commands')
    expect(shape.gates).toEqual([READ, WRITE])
    expect(shape.commands.map(command => [command.name, command.release])).toEqual([
      ['read', { gate: 'read' }],
      ['run', { gate: 'write' }],
    ])
  })

  it('accepts a definition whose commands name declared gates or declare none', () => {
    expect(
      judgeToolDefinition(gated([READ, WRITE], [{ gate: 'read' }, { gate: null }])),
    ).toHaveProperty('ok')
    expect(judgeToolDefinition(gated(undefined, []))).toHaveProperty('ok')
  })

  it('refuses a command naming a gate its tool did not declare', () => {
    expect(implemented([READ], { gate: 'read' }, { gate: 'write' })).toEqual({
      failure: { field: 'input.commands["run"].release.gate', reason: 'unknown-gate' },
    })
    expect(judgeToolDefinition(gated([READ], [undefined, { gate: 'write' }]))).toEqual({
      failure: { field: 'commands[1].release.gate', reason: 'unknown-gate' },
    })
  })

  it('refuses a named gate when the tool declares none, and repeated or malformed gates', () => {
    expect(judgeToolDefinition(gated(undefined, [{ gate: 'read' }]))).toEqual({
      failure: { field: 'commands[0].release.gate', reason: 'unknown-gate' },
    })
    expect(judgeToolDefinition(gated([READ, { ...WRITE, id: 'read' }], []))).toEqual({
      failure: { field: 'gates[1].id', reason: 'duplicate' },
    })
    expect(judgeToolDefinition(gated([], []))).toEqual({
      failure: { field: 'gates', reason: 'empty' },
    })
    expect(judgeToolDefinition(gated([{ ...READ, id: 'Read Me' }], []))).toEqual({
      failure: { field: 'gates[0].id', reason: 'gate-id' },
    })
    expect(judgeToolDefinition(gated([{ ...READ, default: 'never' }], []))).toEqual({
      failure: { field: 'gates[0].default', reason: 'value' },
    })
    expect(judgeToolDefinition(gated([{ ...READ, id: 5 }], []))).toEqual({
      failure: { field: 'gates[0].id', reason: 'type' },
    })
    expect(judgeToolDefinition(gated([{ ...READ, id: 'read!' }], []))).toEqual({
      failure: { field: 'gates[0].id', reason: 'gate-id' },
    })
  })

  it('keeps whether a no at a gate is for the whole session, and refuses any other extent of it', () => {
    const whole = { ...READ, refusedFor: 'session' }
    expect(judgeToolDefinition(gated([whole], []))).toHaveProperty('ok')
    expect(judgeToolDefinition(gated([{ ...READ, refusedFor: 'tenant' }], []))).toEqual({
      failure: { field: 'gates[0].refusedFor', reason: 'value' },
    })
  })

  it('accepts each of the three defaults a gate can have', () => {
    for (const pick of ['deny', 'ask', 'auto'])
      expect(judgeToolDefinition(gated([{ ...READ, default: pick }], []))).toHaveProperty('ok')
  })
})

describe('the gate a command belongs to is read from the definition alone', () => {
  const definition = gated([READ, WRITE], [{ gate: 'write' }, { gate: null }])

  it('answers the gate a command names', () => {
    expect(gateOf(definition, 'read', [])).toEqual({ kind: 'gate', gate: WRITE })
  })

  it('answers ungated only for a command the assembly names', () => {
    expect(gateOf(definition, 'shell', ['shell'])).toEqual({ kind: 'ungated' })
    expect(gateOf(definition, 'shell', [])).toEqual({ kind: 'gate', gate: READ })
    expect(gateOf(definition, 'shell', ['read'])).toEqual({ kind: 'gate', gate: READ })
  })

  it('may be called under no gate only when the assembly names it, and under the first one otherwise', () => {
    expect(commandGatesOf(definition, 'shell', ['shell'])).toEqual([{ kind: 'ungated' }])
    for (const [command, named] of [
      ['shell', []],
      ['shell', ['read']],
      ['missing', ['missing']],
      [null, []],
    ] as const)
      expect(commandGatesOf(definition, command, named)).toEqual([{ kind: 'gate', gate: READ }])
    expect(commandGatesOf(definition, 'read', ['read'])).toEqual([{ kind: 'gate', gate: WRITE }])
  })

  it('puts a command without a release, and a command the tool lacks, under the first gate', () => {
    const partial = gated([WRITE, READ], [{ gate: 'read' }])
    expect(gateOf(partial, 'shell', [])).toEqual({ kind: 'gate', gate: WRITE })
    expect(gateOf(partial, 'missing', ['missing'])).toEqual({ kind: 'gate', gate: WRITE })
    expect(gateOf(partial, null, [])).toEqual({ kind: 'gate', gate: WRITE })
  })

  it('puts every command of a tool that declares no gate under one gate that asks', () => {
    const invoke = { kind: 'gate', gate: { id: 'invoke', title: '调用', default: 'ask' } }
    expect(gateOf(gated(undefined, []), 'read', [])).toEqual(invoke)
    expect(gateOf(gated(undefined, []), 'shell', ['shell'])).toEqual(invoke)
    expect(gateOf(functionDefinition(), null, [])).toEqual(invoke)
    expect(gateOf(gated([], []), 'read', [])).toEqual(invoke)
  })
})

describe('a command whose gate the arguments of the call choose (T8, TL-55)', () => {
  const CODE = { id: 'run-code', title: '装上会运行的代码', default: 'auto' } as const
  const CHANGE = { id: 'change', title: '改动', default: 'ask' } as const
  const chosen = {
    gates: ['run-code', 'change'],
    select: { field: 'path', cases: [{ value: 'plugin', gate: 'run-code' }], otherwise: 'change' },
  }
  const call = (params: string) => `{"command":"shell","params":${params}}`

  it('static gate: the same gate whether the arguments read or not', () => {
    const tool = gated([READ, WRITE], [undefined, { gate: 'write' }])
    expect(gateOf(tool, 'shell', [], call('{"path":"x"}'))).toEqual({
      kind: 'gate',
      gate: WRITE,
    })
    expect(gateOf(tool, 'shell', [], 'not json')).toEqual({ kind: 'gate', gate: WRITE })
  })

  it('chosen by the arguments: the gate the value names, or the one written otherwise', () => {
    const tool = gated([CODE, CHANGE], [undefined, chosen])
    expect(judgeToolDefinition(tool)).toHaveProperty('ok')
    expect(gateOf(tool, 'shell', [], call('{"path":"plugin"}'))).toEqual({
      kind: 'gate',
      gate: CODE,
    })
    expect(gateOf(tool, 'shell', [], call('{"path":"skin"}'))).toEqual({
      kind: 'gate',
      gate: CHANGE,
    })
  })

  it('chosen by the arguments that cannot be read, or none given: the first of its gates', () => {
    const tool = gated([CHANGE, CODE], [undefined, chosen])
    for (const unread of ['not json', call('{}'), call('{"path":5}'), undefined])
      expect(gateOf(tool, 'shell', [], unread)).toEqual({ kind: 'gate', gate: CODE })
  })

  it('may be called under each of its gates, and a static one under its one', () => {
    const tool = gated([CODE, CHANGE], [{ gate: 'change' }, chosen])
    expect(commandGatesOf(tool, 'shell', [])).toEqual([
      { kind: 'gate', gate: CODE },
      { kind: 'gate', gate: CHANGE },
    ])
    expect(commandGatesOf(tool, 'read', [])).toEqual([{ kind: 'gate', gate: CHANGE }])
  })

  it('is refused when it names a gate the tool did not declare, or chooses one not among its gates', () => {
    expect(judgeToolDefinition(gated([CHANGE], [undefined, chosen]))).toEqual({
      failure: { field: 'commands[1].release.gates', reason: 'unknown-gate' },
    })
    const outside = { ...chosen, gates: ['change'] }
    expect(judgeToolDefinition(gated([CODE, CHANGE], [undefined, outside]))).toEqual({
      failure: { field: 'commands[1].release.select', reason: 'unselectable-gate' },
    })
    expect(implemented([CODE, CHANGE], undefined, chosen)).toHaveProperty('ok')
  })
})

describe('a gate may carry a ceiling its default is not wider than (关口的上界)', () => {
  const RELEASE = { id: 'release', title: '释放', default: 'ask', ceiling: 'ask' } as const

  it('keeps the ceiling in the definition, and a gate without one as it was', () => {
    const judged = judgeToolDefinition(gated([READ, RELEASE], [undefined, { gate: 'release' }]))
    if (!('ok' in judged) || judged.ok.kind !== 'commands') throw new Error('commands')
    expect(judged.ok.gates).toEqual([READ, RELEASE])
    expect(Object.keys(judged.ok.gates![0]!)).toEqual(['id', 'title', 'default'])
    const made = implemented([READ, RELEASE], { gate: 'read' }, { gate: 'release' })
    if (!('ok' in made) || made.ok.facts.implements.kind !== 'commands') throw new Error('made')
    expect(made.ok.facts.implements.gates).toEqual([READ, RELEASE])
  })

  it('accepts each default not wider than the ceiling', () => {
    for (const [pick, ceiling] of [
      ['ask', 'ask'],
      ['deny', 'ask'],
      ['deny', 'deny'],
    ])
      expect(judgeToolDefinition(gated([{ ...READ, default: pick, ceiling }], []))).toHaveProperty(
        'ok',
      )
  })

  it('refuses a gate whose default is wider than its ceiling, naming the gate', () => {
    for (const [pick, ceiling] of [
      ['auto', 'ask'],
      ['auto', 'deny'],
      ['ask', 'deny'],
    ])
      expect(
        judgeToolDefinition(gated([READ, { ...RELEASE, default: pick, ceiling }], [])),
      ).toEqual({ failure: { field: 'gates[1].default', reason: 'wider-than-ceiling' } })
    expect(implemented([{ ...RELEASE, default: 'auto' }], undefined, undefined)).toEqual({
      failure: { field: 'gates[0].default', reason: 'wider-than-ceiling' },
    })
  })

  it('refuses a ceiling that is not ask or deny', () => {
    expect(judgeToolDefinition(gated([{ ...RELEASE, ceiling: 'auto' }], []))).toEqual({
      failure: { field: 'gates[0].ceiling', reason: 'value' },
    })
  })
})

describe('the gate for where the programs of a tool connect', () => {
  const source = functionDefinition()
  const plain = Object.fromEntries(
    Object.entries(source).filter(([key]) => key !== 'connects'),
  ) as unknown as ToolDefinition

  it('is there for a function that starts programs, over the gate it is called under', () => {
    const starts = { ...plain, connects: [] } as ToolDefinition
    expect(judgeToolDefinition(starts)).toHaveProperty('ok')
    expect(toolGatesOf(starts).map(({ id }) => id)).toEqual(['invoke', REACH_GATE])
    expect(reachGateOf(starts, null)).toMatchObject({
      gate: { id: REACH_GATE, default: 'ask', targeted: true },
      under: { id: 'invoke' },
    })
    expect(gateOf(starts, null, [])).toMatchObject({ gate: { id: 'invoke' } })
  })

  it('is not there for one that does not say so: what it starts connects nowhere', () => {
    expect(toolGatesOf(plain).map(({ id }) => id)).toEqual(['invoke'])
    expect(reachGateOf(plain, null)).toBeUndefined()
  })

  it('is there for commands only where the gate tells targets apart, over the one the command names', () => {
    const REACH = { id: REACH_GATE, title: '连', default: 'ask', targeted: true } as const
    const releases = [undefined, { gate: 'read', under: 'write' }]
    const tool = gated([READ, WRITE, REACH], releases)
    expect(reachGateOf(tool, 'shell')).toEqual({ gate: REACH, under: WRITE })
    expect(reachGateOf(tool, 'read')).toEqual({ gate: REACH })
    expect(reachGateOf(tool, 'missing')).toEqual({ gate: REACH })
    const { targeted: _apart, ...whole } = REACH
    expect(reachGateOf(gated([READ, WRITE, whole], releases), 'shell')).toBeUndefined()
    expect(
      reachGateOf(gated([{ ...READ, targeted: true }, WRITE], releases), 'shell'),
    ).toBeUndefined()
  })

  it('may bring known targets only where it tells targets apart and nothing holds it below', () => {
    const reach = { id: REACH_GATE, title: '连', default: 'ask', known: ['a.example:443'] }
    const judged = (gate: object) => judgeToolDefinition(gated([gate], []))
    expect(judged({ ...reach, targeted: true })).toHaveProperty('ok')
    for (const gate of [reach, { ...reach, targeted: true, ceiling: 'ask' }])
      expect(judged(gate)).toMatchObject({ failure: { reason: 'nothing-to-know-of' } })
  })
})
