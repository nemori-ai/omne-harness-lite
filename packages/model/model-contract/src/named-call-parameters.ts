import { z } from 'zod'
import { REASONING_EFFORTS } from './root.ts'

const MEDIA_CEILING = 64

const model = z.string().min(1).max(200)
const text = z.string().min(1)
/** A medium as a content reference: the JSON a Models answer or a canvas identifier writes. */
const reference = z.strictObject({
  storage: z.string().min(1).max(200),
  key: z.string().min(1).max(512),
  mediaType: z.string().min(1).max(255),
  bytes: z.string().regex(/^(0|[1-9][0-9]*)$/u),
  digest: z.string().min(1).max(200),
})
const media = z.array(reference).max(MEDIA_CEILING)

// The ask of a decision call, as the decision contract has it: one material, and named questions of three types.
const material = [
  z.string().min(1),
  z.array(z.unknown()).min(1),
  z.record(z.string(), z.unknown()),
] as const
const state = z.union(material).describe('The material to judge: text, or a JSON object or list.')
/** What a question or an option of a decision may be explained with. */
export const DECISION_GUIDANCE = z.union([...material, z.null()])
const guidance = DECISION_GUIDANCE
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

const chat = z.strictObject({
  model,
  prompt: text,
  system: text.optional(),
  media: media.optional(),
  opening: z
    .strictObject({
      text: text.optional(),
      media: media.optional(),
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
})

/** What a caller may set on a model it calls by name, by the call. Every surface that offers such a call takes its
 * parameters from here, under these names. */
export const NAMED_CALL_PARAMETERS = {
  chat,
  decide: z.strictObject({ model, ask }),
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
} as const

/** What one step of a conversation may set on the request it asks of the model of the session: what a chat may, less what
 * the conversation itself says. */
export const CONVERSATION_REQUEST_PARAMETERS = chat
  .pick({ model: true, reasoningEffort: true, maxOutputTokens: true, output: true })
  .partial()
export type ConversationRequest = Readonly<z.output<typeof CONVERSATION_REQUEST_PARAMETERS>>
