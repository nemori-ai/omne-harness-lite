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
  argumentProblems,
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'

export const drbAdoption = describedAdoption({
  owner: '@omne-harness/drb-tools',
  name: 'drb-protocol',
  revision: '2',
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
const memberName = z
  .string()
  .min(1)
  .max(4096)
  .describe('Its id, its role name, or the directory it gives.')
const untitled = title
  .optional()
  .describe('Leave it out only with use: what is made is then for this session alone.')
const use = z
  .boolean()
  .optional()
  .describe(
    'This session works with it from its next step. With no title, the workspace the session has stays first.',
  )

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
    members,
    request,
    title: untitled,
    purpose: purpose.optional(),
    scope: scope.optional(),
    sleep,
    use,
  }),
  use: z.strictObject({ drb }),
  leave: z.strictObject({}),
  adjust: z.strictObject({
    drb: drb.optional().describe('Left out: what is attached to this session.'),
    revision: z.int().min(1).optional().describe('As show gave it. Needed with drb.'),
    title: title.optional(),
    purpose: purpose.optional(),
    scope: scope.optional(),
    sleep,
    remove: z.array(memberName).max(64).optional(),
    add: z.array(newMember.extend({ at: z.int().min(0).optional() })).optional(),
    move: z
      .array(z.strictObject({ member: memberName, to: z.int().min(0) }))
      .max(64)
      .optional()
      .describe('to: 0 makes a workspace the main one.'),
    readonly: z
      .array(memberName)
      .max(64)
      .optional()
      .describe('Workspaces to read and not to write from now on. Only a person undoes it.'),
    roles: z
      .array(z.strictObject({ member: memberName, role: roleSchema }))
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
    request,
    title: untitled,
    purpose: purpose.optional(),
    scope: scope.optional(),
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
    use,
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
  create:
    'Create a DRB for a piece of work. use=true with no title only attaches more workspaces to this session.',
  use: 'Work with the named DRB in place of what is attached.',
  leave: 'Take away all that is attached to this session: the files are then out of reach.',
  adjust:
    'Change members, words, or sleep of a DRB; without drb, what is attached to this session.',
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
  derive: 'Create a DRB from an existing one (use and title as in create).',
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
      const value: unknown = JSON.parse(writeJsonText(read.ok))
      const parsed = shapes[name].safeParse(value)
      if (!parsed.success) {
        const problems = argumentProblems(parsed.error.issues, value)
        return fail({ kind: 'invalid', reason: 'arguments', problems })
      }
      return succeed({ command: name, params: parsed.data } as DrbArguments)
    },
  }
}
