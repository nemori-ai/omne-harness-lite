import { describe, expect, it } from 'vitest'
import {
  commandCallSchema,
  commandMenu,
  declaredReturn,
  toolDeclarationOf,
} from '@omne-harness/tool-contract'
import { toolUsageOf } from '@omne-harness/tool-contract/provider'
import { commandsDefinition, functionDefinition } from './tool-values.ts'

describe('the declaration of one tool', () => {
  it('a function: its description, then the sentence of its return; its parameter schema', () => {
    const definition = functionDefinition()
    if (definition.kind !== 'function') throw new Error('function')
    expect(toolDeclarationOf(definition)).toEqual({
      name: definition.name,
      description: `${definition.description}\n\n${declaredReturn(definition.returns)}`,
      argumentsSchema: definition.parameters.schema,
    })
  })

  it('a command table: its description, then the menu; the call schema', () => {
    const definition = commandsDefinition()
    if (definition.kind !== 'commands') throw new Error('commands')
    expect(toolDeclarationOf(definition)).toEqual({
      name: definition.name,
      description: `${definition.description}\n\n${commandMenu(definition)}`,
      argumentsSchema: commandCallSchema(definition),
    })
  })
})

describe('the usage of a tool or one of its commands', () => {
  it('a function answers its usage only when no command is named', () => {
    const definition = functionDefinition()
    if (definition.kind !== 'function') throw new Error('function')
    expect(toolUsageOf(definition, null)).toEqual({
      definition: definition.adoption,
      command: null,
      description: definition.description,
      parameters: definition.parameters,
      returns: definition.returns,
    })
    expect(toolUsageOf(definition, 'read')).toBe('unknown-command')
  })

  it('a command table answers the usage of a named command, and refuses none or an unknown one', () => {
    const definition = commandsDefinition()
    if (definition.kind !== 'commands') throw new Error('commands')
    const first = definition.commands[0]!
    if (first.parameters.kind !== 'declared') throw new Error('declared')
    expect(toolUsageOf(definition, first.name)).toEqual({
      definition: definition.adoption,
      command: first.name,
      description: first.summary,
      parameters: first.parameters.value,
      returns: first.returns,
    })
    expect(toolUsageOf(definition, null)).toBe('command-required')
    expect(toolUsageOf(definition, 'nope')).toBe('unknown-command')
  })

  it('a command whose parameters its executor owns has no usage in the definition', () => {
    const definition = commandsDefinition()
    if (definition.kind !== 'commands') throw new Error('commands')
    const owned = {
      ...definition.commands[0]!,
      name: 'owned',
      parameters: { kind: 'executor-owned' as const },
    }
    expect(toolUsageOf({ ...definition, commands: [...definition.commands, owned] }, 'owned')).toBe(
      'executor-owned',
    )
  })
})
