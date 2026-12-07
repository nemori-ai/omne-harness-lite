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
  show: 'A DRB: purpose, members and whether each is usable, their operations and changes, who uses it, who subscribed, the latest records (recorded counts them all) and the latest handoffs each with its fate (waiting, working, ended, settled, not-taken). Without drb: the one this session uses.',
  do: 'Do one operation of a member, written <member>.<operation> (nested: <member>/<member>.<operation>), through the target tool and its own gate; result holds what the target answered.',
  find: 'Find the DRBs of this tenant by text and state; more: true tells that others match too.',
  create:
    'Make a DRB for one piece of work. With use, this session uses it at once. The answer says what each member resolved to (a workspace member: its directory) and whether it is ready: there is nothing to look up first.',
  use: 'This session uses this DRB from now on.',
  leave: 'This session stops using its DRB; its subscriptions end. The DRB stays as it is.',
  adjust:
    'Change members, purpose, scope or sleep at the revision you read; refused when it changed since.',
  subscribe:
    'Follow the changes of a DRB this session uses: the whole DRB with the changes of its members, or one member alone (member: named as in do, without an operation). level strong brings each change to you at once; weak (left out) keeps it in your inbox; asking again changes the level. A member whose changes can only be read is refused, saying how to read it.',
  unsubscribe: 'Stop following a DRB, or the one member named.',
  handoff:
    'Hand work over to the named session; refused when that session cannot take it, never given to another.',
  note: 'Leave a remark on the DRB, or on one member (member: named as in do, without an operation), for those who follow it. It asks nobody to act: to have a session act on it, handoff.',
  history:
    'What was done with a DRB: changes, operations with the calls they led to, handoffs with where each went. kinds reads only those kinds, e.g. ["handoff"]; more: true tells that entries are left, after reads on.',
  impact: 'What releasing or deleting a DRB touches now, with the basis to confirm.',
  release:
    'End the DRB: nothing can be done through it any more and its subscribers are told. The person is asked; refused when the impact changed since the basis.',
  delete:
    'Delete the DRB and its own records; members and their contents stay. The person is asked; one in use is released first.',
  derive: 'Make a new DRB from another: keep, reference or replace each member.',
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
