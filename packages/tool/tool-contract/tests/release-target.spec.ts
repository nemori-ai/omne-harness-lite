import { describe, expect, it } from 'vitest'
import type { ToolDefinition, ToolReleaseTargeter } from '@omne-harness/tool-contract'
import {
  defineCommandTool,
  defineFunctionTool,
  defineToolOperation,
  judgeToolDefinition,
} from '@omne-harness/tool-contract/provider'
import {
  commandsDefinition,
  declaration,
  ordinaryAuthor,
  ordinaryReturns,
  parameters,
} from './tool-values.ts'

type Commands = Extract<ToolDefinition, { kind: 'commands' }>

const READ = { id: 'read', title: '读', default: 'auto' } as const
const SITE = { id: 'site', title: '在页面上动作', default: 'ask', targeted: true } as const
const lands: ToolReleaseTargeter<unknown> = async () => ({ kind: 'none' })

function gated(gates: unknown, releases: readonly unknown[]): Commands {
  const source = commandsDefinition()
  if (source.kind !== 'commands') throw new Error('commands')
  return {
    ...source,
    gates,
    commands: source.commands.map((command, index) =>
      releases[index] === undefined ? command : { ...command, release: releases[index] },
    ),
  } as unknown as Commands
}

function operation(releaseTarget?: ToolReleaseTargeter<unknown>) {
  const defined = defineToolOperation({
    parameters: { kind: 'declared', value: parameters() },
    returns: ordinaryReturns,
    author: ordinaryAuthor(),
    ...(releaseTarget === undefined ? {} : { releaseTarget }),
  })
  if (!('ok' in defined)) throw new Error(defined.failure.field)
  return defined.ok
}

function implemented(run: Readonly<{ release?: unknown; target?: true }>) {
  return defineCommandTool({
    encoding: 'wrapped',
    implementation: declaration(),
    gates: [READ, SITE],
    commands: {
      read: { summary: 'Read a page.', operation: operation(), release: { gate: 'read' } },
      run: {
        summary: 'Act on a page.',
        operation: operation(run.target === undefined ? undefined : lands),
        ...(run.release === undefined ? {} : { release: run.release as never }),
      },
    },
  })
}

describe('a gate may be declared targeted, and every command under it lands on a target', () => {
  it('keeps the targeted gate and the command that lands on a target in the definition', () => {
    const judged = judgeToolDefinition(
      gated([READ, SITE], [{ gate: 'read' }, { gate: 'site', target: true }]),
    )
    if (!('ok' in judged) || judged.ok.kind !== 'commands') throw new Error('commands')
    expect(judged.ok.gates).toEqual([READ, SITE])
    expect(judged.ok.commands[1]?.release).toEqual({ gate: 'site', target: true })
  })

  it('lets a command land on a target under a gate that is not targeted', () => {
    expect(
      judgeToolDefinition(gated([READ, SITE], [{ gate: 'read', target: true }])),
    ).toHaveProperty('ok')
  })

  it('refuses a command under a targeted gate that lands on no target', () => {
    expect(judgeToolDefinition(gated([READ, SITE], [{ gate: 'read' }, { gate: 'site' }]))).toEqual({
      failure: { field: 'commands[1].release.target', reason: 'untargeted-command' },
    })
    const chosen = {
      gates: ['read', 'site'],
      select: { field: 'mode', cases: [{ value: 'act', gate: 'site' }] },
    }
    expect(judgeToolDefinition(gated([READ, SITE], [chosen]))).toEqual({
      failure: { field: 'commands[0].release.target', reason: 'untargeted-command' },
    })
    expect(judgeToolDefinition(gated([READ, SITE], [{ ...chosen, target: true }]))).toHaveProperty(
      'ok',
    )
  })

  it('refuses a mark of targeted or of a target that is not true', () => {
    expect(judgeToolDefinition(gated([{ ...SITE, targeted: false }], []))).toEqual({
      failure: { field: 'gates[0].targeted', reason: 'value' },
    })
    expect(judgeToolDefinition(gated([READ], [{ gate: 'read', target: 'yes' }]))).toEqual({
      failure: { field: 'commands[0].release.target', reason: 'type' },
    })
  })
})

describe('a command lands on a target exactly when its author gives the function that reads it', () => {
  it('registers the command with its target and the function on its operation', () => {
    const made = implemented({ release: { gate: 'site', target: true }, target: true })
    if (!('ok' in made) || made.ok.facts.implements.kind !== 'commands') throw new Error('made')
    expect(made.ok.facts.implements.commands[1]?.release).toEqual({ gate: 'site', target: true })
  })

  it('refuses a command declared to land on a target whose operation cannot read it', () => {
    expect(implemented({ release: { gate: 'read', target: true } })).toEqual({
      failure: { field: 'input.commands["run"].release.target', reason: 'release-target-missing' },
    })
  })

  it('refuses a function that reads a target for a command not declared to land on one', () => {
    expect(implemented({ release: { gate: 'read' }, target: true })).toEqual({
      failure: {
        field: 'input.commands["run"].release.target',
        reason: 'release-target-undeclared',
      },
    })
    expect(implemented({ target: true })).toEqual({
      failure: {
        field: 'input.commands["run"].release.target',
        reason: 'release-target-undeclared',
      },
    })
    expect(
      defineFunctionTool({ implementation: declaration(), operation: operation(lands) }),
    ).toEqual({ failure: { field: 'input.operation', reason: 'release-target-undeclared' } })
  })
})
