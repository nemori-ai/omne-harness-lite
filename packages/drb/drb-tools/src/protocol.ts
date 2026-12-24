import { z } from 'zod'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import {
  drbIdSchema,
  kindNameSchema,
  memberIdSchema,
  sleepPolicySchema,
  type RecordKind,
} from '@omne-harness/drb-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'

export const drbAdoption = describedAdoption({
  owner: '@omne-harness/drb-tools',
  name: 'drb-protocol',
  revision: '1',
  changes:
    'One declaration with the command named in the call; a refusal is a value the model reads.',
})
const vocabulary = describedAdoption({
  owner: '@omne-harness/drb-tools',
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
/** The policy as the model reads it: what idle counts from, and that using it again wakes it. */
const sleep = sleepPolicySchema
  .optional()
  .describe(
    'never (with why) or idle: it sleeps once every session using it was idle afterMinutes; with no session using it, counted from its last record other than sleep and wake. Asleep it hears no change; used again through this tool it wakes first.',
  )
const limits = {
  maxBytes: 262_144,
  maxDepth: 16,
  maxItems: 1024,
  maxMembers: 64,
  maxStringLength: 65_536,
  maxNumberLength: 32,
}

export function tree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('DRB protocol JSON is not bounded')
  return read.value
}

/** In the order a model uses them most. */
export const drbCommandNames = [
  'show',
  'do',
  'find',
  'create',
  'use',
  'leave',
  'adjust',
  'subscribe',
  'unsubscribe',
  'handoff',
  'note',
  'history',
  'impact',
  'release',
  'delete',
  'derive',
  'help',
] as const
export type DrbCommandName = (typeof drbCommandNames)[number]

const drb = drbIdSchema
const RECORD_KINDS = [
  'created',
  'adjusted',
  'derived',
  'slept',
  'woke',
  'released',
  'deleted',
  'operation',
  'call',
  'no-call',
  'handoff',
  'note',
  'used',
  'left',
  'checked',
  'unsettled-at-release',
] as const satisfies readonly RecordKind[]
const request = z.string().min(1).max(200)
const memberPath = z.string().min(1).max(400)
// How much a definition holds is judged in one place, the domain: its refusal tells the limit, what was given and what to do next.
const title = z.string()
const purpose = z.string()
const scope = z.string()
const resourceRefSchema = z.strictObject({
  kind: kindNameSchema,
  identity: z.string(),
  scope: z.json().optional(),
})
const roleSchema = z.strictObject({ name: z.string(), purpose: z.string() })
const newMember = z.strictObject({ ref: resourceRefSchema, role: roleSchema })
const members = z.array(newMember)

const shapes = {
  show: z.strictObject({ drb: drb.optional() }),
  do: z.strictObject({
    operation: z.string().min(3).max(400),
    input: z.record(z.string(), z.json()).optional(),
    request: request.optional(),
    drb: drb.optional(),
  }),
  find: z.strictObject({
    text: z.string().max(200).optional(),
    state: z.enum(['open', 'released']).optional(),
    limit: z.int().min(1).max(100).optional(),
    unnamed: z
      .boolean()
      .optional()
      .describe('Also those with no title, each only for one session; left out, they are counted.'),
  }),
  create: z.strictObject({
    title,
    purpose,
    scope,
    members,
    request,
    sleep,
    use: z.boolean().optional(),
  }),
  use: z.strictObject({ drb }),
  leave: z.strictObject({}),
  adjust: z.strictObject({
    drb,
    revision: z.int().min(1),
    title: title.optional(),
    purpose: purpose.optional(),
    scope: scope.optional(),
    sleep,
    remove: z.array(memberIdSchema).max(64).optional(),
    add: z.array(newMember.extend({ at: z.int().min(0).optional() })).optional(),
    move: z
      .array(z.strictObject({ member: memberIdSchema, to: z.int().min(0) }))
      .max(64)
      .optional(),
    roles: z
      .array(z.strictObject({ member: memberIdSchema, role: roleSchema }))
      .max(64)
      .optional(),
  }),
  subscribe: z.strictObject({
    member: memberPath.optional(),
    drb: drb.optional(),
    level: z.enum(['weak', 'strong']).optional(),
  }),
  unsubscribe: z.strictObject({ member: memberPath.optional(), drb: drb.optional() }),
  handoff: z.strictObject({
    to: z.string().min(1).max(500),
    message: z.string().min(1).max(4000),
    request,
    drb: drb.optional(),
  }),
  note: z.strictObject({
    message: z.string().min(1).max(4000),
    member: memberPath.optional(),
    request: request.optional(),
    drb: drb.optional(),
  }),
  history: z.strictObject({
    drb: drb.optional(),
    after: z.int().min(0).optional(),
    limit: z.int().min(1).max(200).optional(),
    kinds: z.array(z.enum(RECORD_KINDS)).min(1).max(RECORD_KINDS.length).optional(),
  }),
  impact: z.strictObject({ drb, action: z.enum(['release', 'delete']) }),
  release: z.strictObject({ drb, basis: z.string().min(1).max(200) }),
  delete: z.strictObject({ drb, basis: z.string().min(1).max(200) }),
  derive: z.strictObject({
    from: drb,
    title,
    purpose,
    scope,
    request,
    keep: z
      .array(
        z.strictObject({
          member: memberIdSchema,
          ref: resourceRefSchema.optional(),
          role: roleSchema.optional(),
        }),
      )
      .max(64)
      .optional(),
    reference: z.boolean().optional(),
    add: members.optional(),
    sleep,
  }),
  help: z.strictObject({ name: z.enum(drbCommandNames).optional() }),
} as const satisfies Record<DrbCommandName, z.ZodType>

export type DrbArguments = {
  [K in DrbCommandName]: Readonly<{ command: K; params: z.output<(typeof shapes)[K]> }>
}[DrbCommandName]
export type ArgumentsOf<K extends DrbCommandName> = Extract<DrbArguments, { command: K }>

export const drbSummaries: Readonly<Record<DrbCommandName, string>> = {
  show: 'Inspect a DRB (or the one this session uses): purpose, members, operations, subscribers, recent records, and handoffs.',
  do: 'Run one member operation <member>.<operation> (nested: <member>/<member>.<operation>) through its tool and gate.',
  find: 'Search tenant DRBs by text and state (defaults to state="open").',
  create: 'Create a DRB for a piece of work (set use=true to attach it to this session at once).',
  use: 'Attach this session to the named DRB.',
  leave:
    'Detach this session from its current DRB and end its subscriptions. Files are then out of reach until a workspace or a DRB is attached again.',
  adjust: 'Update members, purpose, scope, or sleep at the observed revision.',
  subscribe:
    'Subscribe this session to changes of an attached DRB or one member (level: weak=inbox default, strong=immediate delivery).',
  unsubscribe: 'Stop following a DRB or one member.',
  handoff: 'Hand DRB work over to the named session.',
  note: 'Record a remark on the DRB or one member without requesting action.',
  history: 'Read paginated DRB history (changes, operations, handoffs).',
  impact: 'Preview what releasing or deleting a DRB touches and obtain the confirmation basis.',
  release: 'End a DRB using the basis from impact (prompts the person).',
  delete:
    'Delete a DRB and its records using the basis from impact (releases first if open; underlying members stay; prompts the person).',
  derive: 'Create a new DRB derived from an existing one.',
  help: 'Read command usage.',
}

/** The contract's values are immutable, which zod writes as `readOnly`: in a schema that means "do not send". */
const sendable = (ctx: { jsonSchema: { readOnly?: boolean } }) => {
  delete ctx.jsonSchema.readOnly
}

export function drbContract(name: DrbCommandName): ParameterContract {
  const document = z.toJSONSchema(shapes[name], { override: sendable })
  const { $schema: _dialect, ...schema } = document as Record<string, unknown>
  return { schema: tree(schema), vocabulary, descriptions: [] }
}

const strictJson = createDefaultParameterCodec(limits)

/** Parses one command's params. A field the command does not have is invalid: it is never dropped silently. */
export function drbParameterCodec(name: DrbCommandName): ParameterCodec<DrbArguments> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: drbAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const parsed = shapes[name].safeParse(JSON.parse(writeJsonText(read.ok)))
      if (!parsed.success) {
        const problems = parsed.error.issues.map(({ path, message }) =>
          path.length === 0 ? message : `${path.join('.')}: ${message}`,
        )
        return fail({ kind: 'invalid', reason: problems.join('; ') })
      }
      return succeed({ command: name, params: parsed.data } as DrbArguments)
    },
  }
}
