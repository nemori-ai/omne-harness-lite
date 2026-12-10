import type { Adoption } from '@omne-harness/agent-contract'
import type { ToolAvailabilityRead } from '@omne-harness/agent-context'
import type { JsonValue } from '@omne-harness/json-text'

export type Definition = ToolAvailabilityRead['definition']

export const adoption = (name: string): Adoption => ({
  owner: '@omne-harness/harness-server',
  name,
  revision: '0.0.0',
  digest: `sha256:${name}`,
})
export const binding = (name: string): Adoption => ({
  owner: 'session',
  name,
  revision: '0.0.0',
  digest: `sha256:admitted-${name}`,
})
const schemaOf = (field: string): JsonValue => ({
  kind: 'object',
  entries: [
    { key: 'type', value: { kind: 'string', value: 'object' } },
    {
      key: 'properties',
      value: {
        kind: 'object',
        entries: [
          {
            key: field,
            value: {
              kind: 'object',
              entries: [{ key: 'type', value: { kind: 'string', value: 'string' } }],
            },
          },
        ],
      },
    },
  ],
})

export function commandTool(
  name: string,
  description: string,
  commands: readonly Readonly<{ name: string; summary: string; field: string }>[],
): Definition {
  return {
    adoption: adoption(name),
    name,
    description,
    requiredCapabilities: [],
    backgroundAllowed: false,
    declarations: {
      adoption: adoption(`${name}-declarations`),
      environment: null,
      attachments: [],
      inputModalities: ['text'],
      outputModalities: ['text'],
      settings: null,
    },
    kind: 'commands',
    encoding: 'wrapped',
    commands: commands.map(command => ({
      name: command.name,
      summary: command.summary,
      parameters: {
        kind: 'declared',
        value: {
          schema: schemaOf(command.field),
          vocabulary: adoption('json-schema'),
          descriptions: [],
        },
      },
      returns: {
        kind: 'ordinary',
        value: {
          kind: 'encoded-value',
          codec: adoption('codec'),
          value: {
            identity: { id: 'fixture-value', revision: '1', digest: 'sha256:fixture-value' },
            definition: {
              schema: { kind: 'object', entries: [] },
              vocabulary: adoption('json-schema'),
              descriptions: [],
            },
          },
        },
        program: { kind: 'none' },
        body: { kind: 'text', codec: adoption('utf8') },
        offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
      },
    })),
  }
}

export const FILES = commandTool('Files', 'Read and change files of the workspace.', [
  { name: 'read', summary: 'Read one text file.', field: 'path' },
  { name: 'write', summary: 'Write one text file.', field: 'content' },
])
export const SHELL = commandTool('Shell', 'Run commands in the workspace.', [
  { name: 'execute', summary: 'Run one command.', field: 'command' },
])
export const available = (definition: Definition): ToolAvailabilityRead => ({
  kind: 'available',
  definition,
  executor: adoption(`${definition.name}-executor`),
  layer: { kind: 'official' },
})
