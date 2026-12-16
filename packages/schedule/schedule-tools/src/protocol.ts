import { z } from 'zod'
import * as schedule from '@omne-harness/schedule-contract'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'

export const schedulesAdoption = describedAdoption({
  owner: '@omne-harness/schedule-tools',
  name: 'schedules-protocol',
  revision: '2',
  changes:
    'One declaration with the command named in the call; definitions follow the user environment.',
})
const vocabulary = describedAdoption({
  owner: '@omne-harness/schedule-tools',
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
const limits = {
  maxBytes: 65_536,
  maxDepth: 32,
  maxItems: 4096,
  maxMembers: 512,
  maxStringLength: 65_536,
  maxNumberLength: 64,
}

export function tree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('Schedules protocol JSON is not bounded')
  return read.value
}

/** A definition as the agent writes it: no calendar binding and no overlay, so it cannot pick a calendar. */
export const agentDefinitionSchema = z.strictObject({
  label: schedule.ScheduleLabelSchema,
  recurrence: schedule.ScheduleRecurrenceSchema,
  limits: schedule.ScheduleRuleLimitsSchema,
  purpose: schedule.SchedulePurposeAsWrittenSchema,
})
export type AgentDefinition = z.infer<typeof agentDefinitionSchema>

export type ReadDefinition =
  | Readonly<{ kind: 'read'; definition: schedule.ScheduleDefinition }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'basis-unavailable' }>

/** The full definition: what the place of the call fills in for agent work, then the owner's environment. */
export function definitionOf(
  agent: AgentDefinition,
  defaults: schedule.ScheduleSessionDefaults,
): ReadDefinition {
  const completed = schedule.completeDefinition(agent, defaults)
  if (completed.kind !== 'completed') return completed
  const parsed = schedule.ScheduleDefinitionSchema.safeParse({
    ...(completed.definition as object),
    binding: { kind: 'followUserEnvironment' },
    calendarOverlay: null,
  })
  return parsed.success
    ? { kind: 'read', definition: parsed.data }
    : {
        kind: 'refused',
        reason: `the definition does not form a schedule: ${whereOf(parsed.error)}`,
      }
}

const SAID = 3
/** Where a value does not stand, for the agent to correct it: the first fields refused, each with why. */
export const whereOf = (error: z.ZodError): string =>
  error.issues
    .slice(0, SAID)
    .map(issue => `${issue.path.join('.') || 'the whole value'}: ${issue.message}`)
    .join('; ')

/** One line for agent work or a definition that could not be read as written. */
export const unreadLine = (stop: Exclude<ReadDefinition, { kind: 'read' }>): string =>
  stop.kind === 'refused'
    ? `invalid reason=${stop.reason} code=invalid_input`
    : 'unavailable reason=the session of this call cannot be read now, so what the new session leaves out cannot be filled in'

const scheduleId = schedule.ScheduleIdSchema
const revision = z.int().min(1)
const reason = schedule.ScheduleReasonSchema
const control = z.enum(['promote', 'pause', 'resume', 'stop', 'discard'])

export const schedulesCommandNames = [
  'help',
  'preview',
  'create',
  'draft',
  'list',
  'show',
  'history',
  'update',
  'revise',
  'replace',
  ...control.options,
  'recover',
  'features',
  'subscribe',
] as const
export type SchedulesCommandName = (typeof schedulesCommandNames)[number]

const shapes = {
  help: z.strictObject({ name: z.enum(schedulesCommandNames).optional() }),
  preview: z.strictObject({
    definition: agentDefinitionSchema.optional(),
    schedule: scheduleId.optional(),
    count: z.int().min(1).max(20).optional(),
  }),
  create: z.strictObject({ definition: agentDefinitionSchema }),
  draft: z.strictObject({ definition: agentDefinitionSchema, reason }),
  list: z.strictObject({
    state: schedule.ScheduleControlSchema.optional(),
    limit: z.int().min(1).max(50).optional(),
    after: z.string().min(1).optional(),
  }),
  show: z.strictObject({ schedule: scheduleId }),
  history: z.strictObject({ schedule: scheduleId }),
  update: z.strictObject({
    schedule: scheduleId,
    revision,
    label: schedule.ScheduleLabelSchema.optional(),
    instruction: schedule.ScheduleInstructionSchema.optional(),
  }),
  revise: z.strictObject({
    schedule: scheduleId,
    revision,
    definition: agentDefinitionSchema,
    reason,
  }),
  replace: z.strictObject({
    schedule: scheduleId,
    revision,
    definition: agentDefinitionSchema,
    reason,
  }),
  promote: z.strictObject({ schedule: scheduleId, revision, reason: reason.optional() }),
  pause: z.strictObject({ schedule: scheduleId, revision, reason: reason.optional() }),
  resume: z.strictObject({ schedule: scheduleId, revision, reason: reason.optional() }),
  stop: z.strictObject({ schedule: scheduleId, revision, reason: reason.optional() }),
  discard: z.strictObject({ schedule: scheduleId, revision, reason: reason.optional() }),
  recover: z.strictObject({ operation: schedule.ScheduleOperationRefSchema }),
  features: z.strictObject({}),
  subscribe: z.strictObject({
    feature: schedule.ScheduleRefSchema.optional(),
    schedule: scheduleId.optional(),
    revision: revision.optional(),
    parameters: schedule.ScheduleFeatureParametersSchema.optional(),
  }),
} as const satisfies Record<SchedulesCommandName, z.ZodType>

export type SchedulesArguments = {
  [K in SchedulesCommandName]: Readonly<{ command: K; params: z.output<(typeof shapes)[K]> }>
}[SchedulesCommandName]

export const schedulesSummaries: Readonly<Record<SchedulesCommandName, string>> = {
  help: 'Read command usage.',
  preview:
    'Preview next firing times and calendar basis of a definition or saved schedule (pass definition or schedule, not both; saves nothing).',
  create: 'Create an active schedule.',
  draft: 'Save an inactive draft schedule (requires a reason; activate later with promote).',
  list: 'List schedules, newest first.',
  show: 'Inspect one schedule: definition, state, author, and next time.',
  history: 'List revisions of one schedule.',
  update:
    'Update either the label or the agent goal instruction (not both) of an active or paused schedule at the read revision.',
  revise: 'Rewrite a draft schedule at the read revision.',
  replace:
    'Replace the definition of an active or paused schedule at the read revision, superseding the old one.',
  promote: 'Activate a draft schedule.',
  pause: 'Pause an active schedule.',
  resume: 'Resume a paused schedule.',
  stop: 'Permanently stop a schedule.',
  discard: 'Permanently discard your own draft schedule.',
  recover: 'Check the outcome of an unknown schedule write by its operation.',
  features: 'List built-in system schedule features and their parameters.',
  subscribe:
    'Subscribe to a system feature (pass feature and optional parameters), or update an existing subscription (pass schedule, revision, and parameters).',
}

export function schedulesContract(name: SchedulesCommandName): ParameterContract {
  const document = z.toJSONSchema(shapes[name], { io: 'input', unrepresentable: 'any' })
  const { $schema: _dialect, ...schema } = document as Record<string, unknown>
  return { schema: tree(schema), vocabulary, descriptions: [] }
}

/** A new subscription names the feature; a change names the schedule it made, the revision read and the new parameters. */
function subscribesOrChanges(params: object): boolean {
  const has = (field: string) => field in params
  if (has('feature')) return !has('schedule') && !has('revision')
  return has('schedule') && has('revision') && has('parameters')
}

const strictJson = createDefaultParameterCodec(limits)

/** Parses one command's params; anything the schema refuses is invalid before a service is asked. */
export function schedulesParameterCodec(
  name: SchedulesCommandName,
): ParameterCodec<SchedulesArguments> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: schedulesAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const parsed = shapes[name].safeParse(JSON.parse(writeJsonText(read.ok)))
      if (!parsed.success)
        return fail({ kind: 'invalid', reason: parsed.error.issues[0]?.message ?? 'invalid' })
      if (name === 'update' && 'label' in parsed.data === 'instruction' in parsed.data)
        return fail({
          kind: 'invalid',
          reason: 'update takes exactly one of label and instruction',
        })
      if (name === 'subscribe' && !subscribesOrChanges(parsed.data))
        return fail({
          kind: 'invalid',
          reason:
            'subscribe takes feature, or schedule with revision and parameters to change a subscription',
        })
      return succeed({ command: name, params: parsed.data } as SchedulesArguments)
    },
  }
}
