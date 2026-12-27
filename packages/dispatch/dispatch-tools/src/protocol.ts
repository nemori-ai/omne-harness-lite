import { z } from 'zod'
import {
  ALLOW_CEILING,
  DISPATCH_MODES,
  DISPATCH_STATES,
  MESSAGE_MEDIA_CEILING,
  REASONING_EFFORTS,
  contentReferenceSchema,
  dispatchIdSchema,
  loopNameSchema,
  permittedCallSchema,
  sessionRefSchema,
  SHORT_NAME_SAYS,
  shortNameSchema,
  TEXT_CEILING,
} from '@omne-harness/dispatch-contract'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  argumentProblems,
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'

export const agentsAdoption = describedAdoption({
  owner: '@omne-harness/dispatch-tools',
  name: 'agents-protocol',
  revision: '1',
  changes:
    'One declaration with the command named in the call; the session that dispatches, reports or sends comes from the call.',
})
const vocabulary = describedAdoption({
  owner: '@omne-harness/dispatch-tools',
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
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
  if (read.kind !== 'ok') throw new TypeError('Agents protocol JSON is not bounded')
  return read.value
}

export const agentsCommandNames = [
  'help',
  'targets',
  'dispatch',
  'show',
  'withdraw',
  'report',
  'message',
  'list',
] as const
export type AgentsCommandName = (typeof agentsCommandNames)[number]

/** What a listed session is to the session of the call. The values are those of the session directory. */
export const LIST_RELATIONS = [
  'self',
  'parent',
  'child',
  'sibling',
  'upper',
  'lower',
  'rest',
  'handed-off',
  'handed-from',
  'unrelated',
] as const

const text = z.string().min(1).max(TEXT_CEILING)
const shapes = {
  help: z.strictObject({ name: z.enum(agentsCommandNames).optional() }),
  targets: z.strictObject({}),
  dispatch: z
    .strictObject({
      mode: z.enum(DISPATCH_MODES).exclude(['workflow']),
      agent: z.string().min(1).max(200).optional(),
      instruction: text,
      expectation: z.string().min(1).max(4000).optional(),
      shape: z
        .record(z.string(), z.json())
        .optional()
        .describe(
          'A JSON Schema the report is held to: the root an object, every object with additionalProperties false and every property required; types, items, enum and description. The report must then be JSON that fits it.',
        ),
      loop: loopNameSchema.optional(),
      model: z.string().min(1).max(200).optional(),
      effort: z.enum(REASONING_EFFORTS).optional(),
      allow: z
        .array(permittedCallSchema)
        .min(1)
        .max(ALLOW_CEILING)
        .optional()
        .describe(
          'What the agent may do on your permission, each as one call you could make yourself: the permission that call comes under is meant, for the application or site it names where it names one, and not that one call alone. It counts only while you may do it unasked yourself. Without it, what a person would have to approve is refused there: nobody can be asked.',
        ),
      isolated: z
        .boolean()
        .optional()
        .describe(
          'true: the agent changes files in a copy of its own, and the system takes them into yours when it is done. Give it to every one of several works that change files at the same time, also when each changes files of its own.',
        ),
      name: shortNameSchema
        .optional()
        .describe(
          `What this work does, for the person who watches it, as 运费: at most ${SHORT_NAME_SAYS}. Needed with isolated: true, and different for each.`,
        ),
    })
    .refine(({ mode, agent }) => mode === 'spawn' || agent !== undefined, {
      path: ['agent'],
      message: 'only a spawn may leave it out; Agents targets lists them',
    })
    .refine(({ mode, allow }) => mode !== 'handoff' || allow === undefined, {
      path: ['allow'],
      message: 'nothing with a handoff: the person who attends that session is asked there',
    })
    .refine(({ isolated, name }) => isolated !== true || name !== undefined, {
      path: ['name'],
      message: `with isolated: true, what this work does, in at most ${SHORT_NAME_SAYS}`,
    })
    .refine(({ mode, isolated }) => mode !== 'handoff' || isolated === undefined, {
      path: ['isolated'],
      message: 'nothing with a handoff: the same work goes on in the same place',
    }),
  show: z.strictObject({ dispatch: dispatchIdSchema }),
  withdraw: z.strictObject({ dispatch: dispatchIdSchema }),
  report: z.strictObject({ text }),
  message: z.strictObject({
    to: sessionRefSchema,
    text,
    id: z
      .string()
      .regex(/^[A-Za-z0-9._-]{1,64}$/)
      .optional(),
    media: z.array(contentReferenceSchema).min(1).max(MESSAGE_MEDIA_CEILING).optional(),
  }),
  list: z.strictObject({
    relation: z.enum(LIST_RELATIONS).optional(),
    attendance: z.enum(['attended', 'unattended']).optional(),
    definition: z.string().min(1).max(200).optional(),
    dispatch: z.enum(DISPATCH_STATES).optional(),
    archived: z.boolean().optional(),
    cursor: z.string().min(1).max(4096).optional(),
    limit: z.int().min(1).max(50).optional(),
  }),
} as const satisfies Record<AgentsCommandName, z.ZodType>

export type AgentsArguments = {
  [K in AgentsCommandName]: Readonly<{ command: K; params: z.output<(typeof shapes)[K]> }>
}[AgentsCommandName]
export type ArgumentsOf<K extends AgentsCommandName> = Extract<AgentsArguments, { command: K }>

export const agentsSummaries: Readonly<Record<AgentsCommandName, string>> = {
  help: 'Read command usage.',
  targets: 'List agent definitions you can dispatch to now with their types and descriptions.',
  dispatch:
    'Start work in a new background session: delegate (instruction alone; the subagent reads files and inspects context in its own session) and spawn (forked prior conversation plus instruction) wake you with a report reminder when done (do not poll); handoff transfers to an attended session with no report. Works that change files side by side each get isolated: true and a name, also when each has files of its own: each then works in a copy, and the system takes it into yours. agent is from targets (optional only for spawn); shape is an optional strict JSON Schema object constraining a JSON report.',
  show: 'Read one dispatch: state, report, destination, and stop progress.',
  withdraw: 'Stop a dispatch you made before its report returns.',
  report: 'Submit the single report of work dispatched to this session.',
  message:
    'Send a message (and optional stored media references) to another session of this tenant without ending any dispatch.',
  list: 'List sessions with relation, attendance, definition, and dispatch state.',
}

/** The contract's values are immutable, which zod writes as `readOnly`: in a schema that means "do not send". */
const sendable = (ctx: { jsonSchema: { readOnly?: boolean } }) => {
  delete ctx.jsonSchema.readOnly
}

export const agentsContract = (name: AgentsCommandName): ParameterContract =>
  contractOf(shapes[name])

export function contractOf(shape: z.ZodType): ParameterContract {
  const document = z.toJSONSchema(shape, { override: sendable })
  const { $schema: _dialect, ...schema } = document as Record<string, unknown>
  return { schema: tree(schema), vocabulary, descriptions: [] }
}

const strictJson = createDefaultParameterCodec(limits)

export const agentsParameterCodec = (name: AgentsCommandName): ParameterCodec<AgentsArguments> =>
  commandCodec(shapes[name], name, agentsAdoption)

/** Parses one command's params. A field the command does not have is invalid: it is never dropped silently. */
export function commandCodec<A>(
  shape: z.ZodType,
  name: string,
  adoption: typeof agentsAdoption,
): ParameterCodec<A> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const value: unknown = JSON.parse(writeJsonText(read.ok))
      const parsed = shape.safeParse(value)
      if (!parsed.success) {
        const problems = argumentProblems(parsed.error.issues, value)
        return fail({ kind: 'invalid', reason: 'arguments', problems })
      }
      return succeed({ command: name, params: parsed.data } as A)
    },
  }
}
