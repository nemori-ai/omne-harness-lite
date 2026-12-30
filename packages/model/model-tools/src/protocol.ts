import { z } from 'zod'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { EMBEDDING_FORMS, REASONING_EFFORTS } from '@omne-harness/model-contract'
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
const model = z.string().min(1).max(200)
const text = z.string().min(1).max(TEXT_CEILING)
const MEDIA_CEILING = 64
/** A medium as a content reference: the JSON a Models answer or a canvas identifier writes. */
const reference = z.strictObject({
  storage: z.string().min(1).max(200),
  key: z.string().min(1).max(512),
  mediaType: z.string().min(1).max(255),
  bytes: z.string().regex(/^(0|[1-9][0-9]*)$/u),
  digest: z.string().min(1).max(200),
})
// The ask of a decision call, as the decision contract has it: one material, and named questions of three types.
const material = [
  z.string().min(1),
  z.array(z.unknown()).min(1),
  z.record(z.string(), z.unknown()),
] as const
const state = z.union(material).describe('The material to judge: text, or a JSON object or list.')
const guidance = z.union([...material, z.null()])
const question = z.discriminatedUnion('type', [
  z.strictObject({
    type: z
      .literal('noul')
      .describe('Whether a statement holds; answered as a probability from 0 to 1.'),
    instructions: guidance.optional(),
    criteria: z.strictObject({ true: guidance.optional(), false: guidance.optional() }).optional(),
  }),
  z.strictObject({
    type: z
      .literal('choice')
      .describe('Which one of named options; answered with one option name.'),
    instructions: guidance.optional(),
    criteria: z
      .record(z.string().min(1), guidance)
      .describe('Each option by its name, with what it means.'),
  }),
  z.strictObject({
    type: z.literal('score').describe('How far along a scale; answered with a score.'),
    instructions: guidance.optional(),
    criteria: z.array(state).min(1).describe('The levels of the scale, from lowest to highest.'),
  }),
])
const ask = z.strictObject({
  state,
  questions: z.record(z.string().min(1), question).describe('Each question by a name you choose.'),
})

const MOST_ITEMS = 1024
const part = z.union([z.string().min(1).max(TEXT_CEILING), reference])
/** One thing to compare: a text, a medium, or several of them that are read as one. */
const item = z.union([part, z.array(part).min(1).max(16)])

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
  generate: z.strictObject({
    model,
    parameters: z
      .record(
        z.string().min(1).max(64),
        z.union([
          text,
          z.number(),
          z.boolean(),
          reference,
          z.array(reference).min(1).max(MEDIA_CEILING),
        ]),
      )
      .describe(
        'Each parameter by its name, as inspect of the model declares them; prompt is one. A media parameter takes a content reference or a list of them.',
      ),
  }),
  chat: z.strictObject({
    model,
    prompt: text,
    system: text.optional(),
    media: z.array(reference).min(1).max(8).optional(),
    opening: z
      .strictObject({
        text: text.optional(),
        media: z.array(reference).min(1).max(8).optional(),
        again: z
          .boolean()
          .optional()
          .describe(
            'true when at least two more calls with this same opening, model and system come within the hour; with fewer it can cost more than it saves.',
          ),
      })
      .optional()
      .describe('What this call shares, word for word, with others; it goes before prompt.'),
    maxOutputTokens: z.int().min(1).max(1_000_000).optional(),
    reasoningEffort: z
      .enum(REASONING_EFFORTS)
      .optional()
      .describe(
        'How hard the model thinks before it answers: one of the reasoningEfforts search and inspect give for it. Left out, its defaultReasoningEffort is used, or what the provider does by itself.',
      ),
    output: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        'A JSON Schema the reply is held to by the provider. Every object lists all its properties in required and sets additionalProperties to false.',
      ),
    run_in_background: inBackground,
  }),
  decide: z.strictObject({ model, ask, run_in_background: inBackground }),
  embed: z.strictObject({
    model,
    items: z
      .array(item)
      .min(1)
      .max(MOST_ITEMS)
      .describe(
        'What to place, one after another: a text, a content reference, or a list of those that is read as one item.',
      ),
    purpose: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe(
        'What the vectors are for, one of the purposes inspect gives: to search, embed what is searched as document and the question as query.',
      ),
    dimensions: z.int().min(1).max(100_000).optional(),
    documents: z
      .array(z.int().min(1))
      .min(1)
      .max(MOST_ITEMS)
      .optional()
      .describe(
        'When the items are pieces of documents: how many pieces each document has, in order. Each piece is then read with the rest of its document in view.',
      ),
    form: z
      .enum(EMBEDDING_FORMS)
      .optional()
      .describe('single: one vector an item; many: one for each token of it.'),
    run_in_background: inBackground,
  }),
  rerank: z.strictObject({
    model,
    query: item.describe('What is looked for: a text, a content reference, or a list of those.'),
    documents: z
      .array(item)
      .min(1)
      .max(MOST_ITEMS)
      .describe('What to put in order. The result names them by their place here, from 0.'),
    top: z.int().min(1).max(MOST_ITEMS).optional().describe('Only this many of the best.'),
    instructions: text.optional().describe('What counts as a match, for a model that takes it.'),
    run_in_background: inBackground,
  }),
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
