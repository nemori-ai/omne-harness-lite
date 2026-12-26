import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import type { ToolShapeParameters } from './authoring.ts'
import type { ParameterContract, ToolDefinition } from './definitions.ts'
import type { Adoption } from './identity.ts'
import { judgeToolDefinition } from './judge-definition.ts'
import { readShape } from './resident-key.ts'

const AWAY = 'This tool is not here now: a call of it runs nothing and says so.'
const TEXT = ['text'] as const
/** A session keeps the schemas of the tools it took, each within what a definition may say. */
const SCHEMA_LIMITS = {
  maxBytes: 1 << 20,
  maxDepth: 128,
  maxItems: 1 << 16,
  maxMembers: 1 << 16,
  maxStringLength: 1 << 20,
  maxNumberLength: 64,
}

function contractOf(
  parameters: Extract<ToolShapeParameters, { kind: 'declared' }>,
  revision: string,
): ParameterContract | undefined {
  const schema = readJsonText(parameters.schema, SCHEMA_LIMITS)
  if (schema.kind !== 'ok') return undefined
  return {
    schema: schema.value,
    vocabulary: { ...parameters.vocabulary, revision },
    descriptions: [],
  }
}

/** A definition in the shape a session took a tool in, for a tool whose own definition is not to be had any more. Undefined: what was kept is no shape. */
export function standInDefinition(adoption: Adoption, kept: JsonValue): ToolDefinition | undefined {
  const shape = readShape(kept, 'shape')
  if ('failure' in shape) return undefined
  const parametersOf = (given: ToolShapeParameters) =>
    given.kind === 'declared'
      ? { kind: 'declared' as const, value: contractOf(given, adoption.revision) }
      : given
  const returns = {
    kind: 'structured',
    value: { kind: 'tool-result', contract: adoption },
    program: { kind: 'none' },
    body: { kind: 'none' },
    offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
  } as const
  const { ok } = shape
  const implemented =
    ok.kind === 'commands'
      ? {
          kind: ok.kind,
          encoding: 'wrapped' as const,
          commands: ok.commands.map(({ name, parameters }) => ({
            name,
            summary: AWAY,
            parameters: parametersOf(parameters),
            returns,
          })),
        }
      : ok.parameters.kind === 'declared' && {
          kind: ok.kind,
          parameters: contractOf(ok.parameters, adoption.revision),
          returns,
        }
  const judged = judgeToolDefinition({
    adoption,
    name: ok.name,
    description: AWAY,
    requiredCapabilities: [],
    backgroundAllowed: false,
    declarations: {
      adoption,
      environment: null,
      attachments: [],
      inputModalities: TEXT,
      outputModalities: TEXT,
      settings: null,
    },
    ...implemented,
  })
  return 'ok' in judged ? judged.ok : undefined
}
