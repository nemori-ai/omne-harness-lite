import { z } from 'zod'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import {
  BODY_CEILING,
  filterSchema,
  levelSchema,
  locatorSchema,
  noteSchema,
  scopeSchema,
  termSchema,
} from '@omne-harness/notification-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  argumentProblems,
  createDefaultParameterCodec,
  describedAdoption,
  type ArgumentIssue,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'

export const notificationsAdoption = describedAdoption({
  owner: '@omne-harness/notification-tools',
  name: 'notifications-protocol',
  revision: '2',
  changes:
    'One declaration with the command named in the call; the emitter of a post comes from the call; a subscribe is one commit.',
})
const vocabulary = describedAdoption({
  owner: '@omne-harness/notification-tools',
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
const limits = {
  maxBytes: 262_144,
  maxDepth: 16,
  maxItems: 1024,
  maxMembers: 64,
  maxStringLength: BODY_CEILING,
  maxNumberLength: 32,
}

export function tree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('Notifications protocol JSON is not bounded')
  return read.value
}

export const notificationsCommandNames = [
  'help',
  'send',
  'sent',
  'inbox',
  'read',
  'done',
  'dismiss',
  'restore',
  'snooze',
  'sources',
  'subscriptions',
  'subscribe',
  'unsubscribe',
  'strategy',
] as const
export type NotificationsCommandName = (typeof notificationsCommandNames)[number]

/** The two types of a post. A post without one is routine. */
export const postTypes = ['urgent', 'routine'] as const
export type PostType = (typeof postTypes)[number]

/** The agent's own name for one post. With the emitter it makes the event id, so the same id again is the same post. */
const id = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/)
const notification = z.strictObject({
  source: z.string().min(1).max(100),
  event: z.string().min(1).max(200),
})
const kind = z.strictObject({
  source: z.string().min(1).max(100),
  type: z.string().min(1).max(100),
})

const shapes = {
  help: z.strictObject({ name: z.enum(notificationsCommandNames).optional() }),
  send: z.strictObject({
    id,
    title: z.string().min(1).max(200),
    body: z.string().max(BODY_CEILING).optional(),
    locator: locatorSchema.optional(),
    replace: z.string().min(1).max(120).optional(),
    renotify: z.boolean().optional(),
    type: z.enum(postTypes).optional(),
  }),
  sent: z.strictObject({ id }),
  inbox: z.strictObject({
    filter: z.enum(['unresolved', 'all']).optional(),
    after: z.int().min(0).optional(),
    limit: z.int().min(1).max(50).optional(),
  }),
  read: notification,
  done: notification,
  dismiss: notification,
  restore: notification,
  snooze: notification.extend({
    minutes: z.int().min(1).max(43_200).optional(),
    clear: z.boolean().optional(),
  }),
  sources: z.strictObject({}),
  subscriptions: z.strictObject({}),
  subscribe: kind.extend({
    level: levelSchema,
    scope: scopeSchema.optional(),
    filter: filterSchema.optional(),
    note: noteSchema.optional(),
    term: termSchema.optional(),
  }),
  unsubscribe: kind.extend({ scope: scopeSchema.optional(), filter: filterSchema.optional() }),
  strategy: z.strictObject({
    action: z.enum(['show', 'set', 'default']),
    kind: z.string().min(1).max(100).optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  }),
} as const satisfies Record<NotificationsCommandName, z.ZodType>

export const subscribeParamsSchema = shapes.subscribe

export type NotificationsArguments = {
  [K in NotificationsCommandName]: Readonly<{ command: K; params: z.output<(typeof shapes)[K]> }>
}[NotificationsCommandName]
export type ArgumentsOf<K extends NotificationsCommandName> = Extract<
  NotificationsArguments,
  { command: K }
>

export const notificationsSummaries: Readonly<Record<NotificationsCommandName, string>> = {
  help: 'Read command usage.',
  send: 'Post one item to the owner (type urgent or default routine; same id is idempotent; replace supersedes an earlier key; optional locator {kind: session|schedule|job|drb, ref}).',
  sent: 'Check whether a post was accepted and how each recipient disposed it.',
  inbox: 'List your inbox, oldest first (unresolved only unless filter=all).',
  read: 'Read one notification of your inbox in full without marking it.',
  done: 'Mark a notification as handled.',
  dismiss: 'Mark a notification as not needing action.',
  restore: 'Undo done or dismiss.',
  snooze: 'Defer reminders for one notification by minutes, or clear a snooze.',
  sources: 'List subscribable sources, event types, subjects and attributes.',
  subscriptions: 'List your subscriptions.',
  subscribe: 'Set your subscription to one event type.',
  unsubscribe: 'Reset one subscription to its default.',
  strategy: 'Read (show), update (set), or reset (default) your inbox reminder strategy.',
}

/** The contract's values are immutable, which zod writes as `readOnly`: in a schema that means "do not send". */
const sendable = (ctx: { jsonSchema: { readOnly?: boolean } }) => {
  delete ctx.jsonSchema.readOnly
}

export function notificationsContract(name: NotificationsCommandName): ParameterContract {
  const document = z.toJSONSchema(shapes[name], { override: sendable })
  const { $schema: _dialect, ...schema } = document as Record<string, unknown>
  return { schema: tree(schema), vocabulary, descriptions: [] }
}

const strictJson = createDefaultParameterCodec(limits)

/** A condition of a filter in neither form is told both forms, with its own attribute. */
function readable(issue: ArgumentIssue): ArgumentIssue {
  const [field, attribute] = issue.path
  if (field !== 'filter' || issue.path.length !== 2 || issue.code !== 'invalid_union') return issue
  const message = `a condition is {"equals": "…"} or {"in": ["…"]}; write {"${String(attribute)}": {"equals": "…"}}`
  return { path: issue.path, message }
}

/** Parses one command's params. A field the command does not have is invalid: it is never dropped silently. */
export function notificationsParameterCodec(
  name: NotificationsCommandName,
): ParameterCodec<NotificationsArguments> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: notificationsAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const value: unknown = JSON.parse(writeJsonText(read.ok))
      const parsed = shapes[name].safeParse(value)
      if (!parsed.success) {
        const problems = argumentProblems(parsed.error.issues.map(readable), value)
        return fail({ kind: 'invalid', reason: 'arguments', problems })
      }
      return succeed({ command: name, params: parsed.data } as NotificationsArguments)
    },
  }
}
