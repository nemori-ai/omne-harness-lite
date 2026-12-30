import { z } from 'zod'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { NAMED_CALL_PARAMETERS } from '@omne-harness/model-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  argumentProblems,
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'

export const OWNER = '@omne-harness/model-tools'

export const modelsAdoption = describedAdoption({
  owner: OWNER,
  name: 'models-protocol',
  revision: '1',
  changes:
    'One declaration with the command named in the call; the tenant and the session come from the call.',
})
export const modelsVocabulary = describedAdoption({
  owner: OWNER,
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
const TEXT_CEILING = 65_536
const limits = {
  maxBytes: 1_048_576,
  maxDepth: 16,
  maxItems: 1024,
  maxMembers: 64,
  maxStringLength: TEXT_CEILING,
  maxNumberLength: 32,
}

export function tree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('Models protocol JSON is not bounded')
  return read.value
}

export const modelsCommandNames = [
  'help',
  'providers',
  'search',
  'inspect',
  'generate',
  'chat',
  'decide',
  'embed',
  'rerank',
] as const
/** The commands that make a Model call: each waits for it. */
export const CALL_COMMANDS = ['generate', 'chat', 'decide', 'embed', 'rerank'] as const
export type CallCommand = (typeof CALL_COMMANDS)[number]
export type ModelsCommandName = (typeof modelsCommandNames)[number]

export const SEARCHABLE_KINDS = [
  'llm',
  'decisions',
  'live',
  'generation',
  'embedding',
  'rerank',
] as const
export const MODALITY_NAMES = ['text', 'image', 'voice', 'video'] as const

// One modality written alone is a list of one: models write it so, and nothing is lost.
const modalities = z.preprocess(
  value => (typeof value === 'string' ? [value] : value),
  z.array(z.enum(MODALITY_NAMES)).min(1).max(4),
)
const { chat, decide, embed, generate, rerank } = NAMED_CALL_PARAMETERS
const { model } = generate.shape

const inBackground = z
  .boolean()
  .optional()
  .describe('true starts the call in the background and returns a placeholder at once.')

const shapes = {
  help: z.strictObject({ name: z.enum(modelsCommandNames).optional() }),
  providers: z.strictObject({}),
  search: z.strictObject({
    kind: z.enum(SEARCHABLE_KINDS).optional(),
    input: modalities.optional(),
    output: modalities.optional(),
  }),
  inspect: z.strictObject({
    model,
    kind: z.enum(SEARCHABLE_KINDS).optional(),
    values: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe('Lists the values one parameter takes, page by page, instead of the whole card.'),
    after: z.string().min(1).max(200).optional().describe('The last value of the page before.'),
    limit: z.int().min(1).max(200).optional(),
  }),
  generate,
  chat: chat.extend({ run_in_background: inBackground }),
  decide: decide.extend({ run_in_background: inBackground }),
  embed: embed.extend({ run_in_background: inBackground }),
  rerank: rerank.extend({ run_in_background: inBackground }),
} as const satisfies Record<ModelsCommandName, z.ZodType>

export type ModelsArguments = {
  [K in ModelsCommandName]: Readonly<{ command: K; params: z.output<(typeof shapes)[K]> }>
}[ModelsCommandName]
export type ArgumentsOf<K extends ModelsCommandName> = Extract<ModelsArguments, { command: K }>

export const modelsSummaries: Readonly<Record<ModelsCommandName, string>> = {
  help: 'Read command usage.',
  providers:
    'The model providers of this tenant: whether each key works, and the models on, by kind.',
  search:
    'The models of a kind you can use now, what each takes and gives, the reasoning efforts it has, and why one cannot be used.',
  inspect:
    'The facts of one model: what it takes and gives, its limits and parameters, its usage unit.',
  generate:
    'Generate media (image, video, or speech) with a generation model; runs in the background and shows products to the person.',
  chat: 'Put one question to another model, without tools; it sees the media you name.',
  decide: 'Put typed questions about one material to a decision model and take its answers.',
  embed:
    'Turn texts or media into vectors: see which items are near each other, or take the numbers in a program.',
  rerank: 'Put documents in the order of how well they match a query.',
}

/** The contract's values are immutable, which zod writes as `readOnly`: in a schema that means "do not send". */
const sendable = (ctx: { jsonSchema: { readOnly?: boolean } }) => {
  delete ctx.jsonSchema.readOnly
}

export function modelsContract(name: ModelsCommandName): ParameterContract {
  const document = z.toJSONSchema(shapes[name], { override: sendable })
  const { $schema: _dialect, ...schema } = document as Record<string, unknown>
  return { schema: tree(schema), vocabulary: modelsVocabulary, descriptions: [] }
}

export function readModelsParams(name: ModelsCommandName, given: unknown) {
  const read = shapes[name].safeParse(given)
  return read.success
    ? { success: true as const, args: { command: name, params: read.data } as ModelsArguments }
    : { success: false as const, error: read.error }
}

const strictJson = createDefaultParameterCodec(limits)

/** Parses one command's params. A field the command does not have is invalid: it is never dropped silently. */
export function modelsParameterCodec(name: ModelsCommandName): ParameterCodec<ModelsArguments> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: modelsAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const given: unknown = JSON.parse(writeJsonText(read.ok))
      const parsed = shapes[name].safeParse(given)
      if (!parsed.success)
        return fail({
          kind: 'invalid',
          reason: 'arguments',
          problems: argumentProblems(parsed.error.issues, given),
        })
      return succeed({ command: name, params: parsed.data } as ModelsArguments)
    },
  }
}
