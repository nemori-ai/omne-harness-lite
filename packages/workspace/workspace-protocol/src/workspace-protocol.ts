import { defineProtocol, ruleCodec, type Rule, type RuleValue } from '@omne-harness/public-contract'

type Fields = Readonly<Record<string, { readonly rule: Rule; readonly optional?: true }>>

const text = { kind: 'text' } as const
const tenant = { kind: 'tenant' } as const
const string = { kind: 'string' } as const
const count = { kind: 'count' } as const

const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const
const literal = <const V extends readonly string[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
const array = <const R extends Rule>(item: R) => ({ kind: 'array', item }) as const
const oneOf = <const R extends readonly Rule[]>(...rules: R) => ({ kind: 'one-of', rules }) as const
const kind = <const K extends string>(value: K) => ({ rule: literal(value) })

const ofTenant = { tenant: { rule: tenant } } as const
const none = ruleCodec(object({}))
/** The reason is a code of the workspace domain or of the management type that refused. */
const refused = ruleCodec(object({ reason: { rule: text } }))

const registration = {
  ...ofTenant,
  operation: { rule: text },
  address: { rule: text },
  type: { rule: text, optional: true },
} as const
const registered = ruleCodec(
  object({ workspace: { rule: text }, instance: { rule: text }, type: { rule: text } }),
)

const standing = literal('participant', 'admin', 'owner')
const summaryFields = {
  workspace: { rule: text },
  type: { rule: text },
  standing: { rule: standing },
} as const
const summary = object(summaryFields)
const availability = oneOf(
  object({ kind: kind('available'), directory: { rule: text }, basis: { rule: text } }),
  object({ kind: kind('unavailable'), reason: { rule: text } }),
  object({ kind: kind('unknown') }),
)
const instance = object({
  instance: { rule: text },
  address: { rule: text },
  availability: { rule: availability },
})
const view = object({ ...summaryFields, instances: { rule: array(instance) } })

const read = { identity: 'login', effect: 'read', limit: 'small', countsAsAccess: true } as const
const commit = {
  identity: 'login',
  effect: 'commit',
  limit: 'small',
  countsAsAccess: true,
} as const

const changeFields = { ...ofTenant, operation: { rule: text }, workspace: { rule: text } } as const
const changes = <const F extends Fields>(fields: F) => ({
  change: {
    ...commit,
    body: ruleCodec(object(fields)),
    outcomes: { succeeded: none, 'no-change': none, invalid: refused, conflict: none },
  },
  query: {
    ...read,
    body: ruleCodec(object(fields)),
    outcomes: { succeeded: none, 'not-committed': none },
  },
})
const onTarget = changes({ ...changeFields, target: { rule: tenant } })
const onSelf = changes(changeFields)
const onInstance = changes({ ...changeFields, instance: { rule: text } })
const claimedInstance = ruleCodec(
  object({
    workspace: { rule: text },
    instance: { rule: text },
    by: { rule: literal('known', 'associated', 'registered') },
  }),
)
const association = { ...changeFields, address: { rule: text } } as const
const associated = ruleCodec(object({ instance: { rule: text } }))

const ofFile = {
  ...ofTenant,
  workspace: { rule: text },
  instance: { rule: text },
  path: { rule: text },
} as const
const modifiedMs = { rule: count } as const
const fileLook = { kind: kind('file'), bytes: { rule: count }, modifiedMs } as const
const directoryLook = { kind: kind('directory'), modifiedMs } as const
const linkLook = { kind: kind('link') } as const
const ignored = { rule: { kind: 'boolean' } } as const
const named = { name: { rule: string }, ignored } as const
const fileEntry = oneOf(
  object({ ...named, ...fileLook }),
  object({ ...named, ...directoryLook }),
  object({ ...named, ...linkLook }),
)
const skipped = array(
  object({ why: { rule: text }, count: { rule: count }, first: { rule: array(string) } }),
)
const nullable = <const R extends Rule>(rule: R) => oneOf(rule, { kind: 'null' } as const)
const position = object({ path: { rule: string }, line: { rule: count, optional: true } })
const pattern = oneOf(
  object({ by: kind('name'), name: { rule: string } }),
  object({ by: kind('text'), text: { rule: string } }),
  object({ by: kind('regex'), regex: { rule: string } }),
)
const hit = object({
  path: { rule: string },
  kind: { rule: literal('file', 'directory', 'link') },
  line: { rule: nullable(object({ number: { rule: count }, excerpt: { rule: string } })) },
})
const noFile = ruleCodec(
  oneOf(
    object({ what: { rule: literal('path') } }),
    object({ what: { rule: literal('instance') }, reason: { rule: text } }),
  ),
)
const ofFiles = <const F extends Fields, const R extends Rule>(asked: F, answered: R) => ({
  ...read,
  since: 2,
  body: ruleCodec(object({ ...ofFile, ...asked })),
  outcomes: { succeeded: ruleCodec(answered), 'not-found': noFile, invalid: refused },
})

const move = object({ from: { rule: string }, to: { rule: string } })
const change = object({
  files: { rule: array(string) },
  moved: { rule: array(move) },
  by: {
    rule: oneOf(
      object({ kind: kind('named'), name: { rule: string } }),
      object({ kind: kind('another-participant') }),
      object({ kind: kind('unknown') }),
    ),
  },
})

/** A commit names itself with `operation`: after `unknown`, the query with the same body says what was done; `claim` has none, for it asked again with the same body answers the same instance. */
export const workspaceProtocol = defineProtocol({
  name: 'workspace',
  major: 1,
  operations: {
    /** Makes a directory of the server's machine a workspace. Nothing in the directory is touched. */
    register: {
      ...commit,
      body: ruleCodec(object(registration)),
      outcomes: {
        succeeded: registered,
        'no-change': registered,
        invalid: refused,
        conflict: none,
      },
    },
    'query-register': {
      ...read,
      body: ruleCodec(object(registration)),
      outcomes: { succeeded: registered, 'not-committed': none },
    },
    claim: {
      ...commit,
      body: ruleCodec(object({ ...ofTenant, operation: { rule: text }, address: { rule: text } })),
      outcomes: {
        succeeded: claimedInstance,
        'no-change': claimedInstance,
        invalid: refused,
        conflict: none,
      },
      since: 3,
    },
    list: {
      ...read,
      body: ruleCodec(object(ofTenant)),
      outcomes: { succeeded: ruleCodec(object({ workspaces: { rule: array(summary) } })) },
    },
    /** A workspace the tenant has no relation with answers the same as one that does not exist. */
    describe: {
      ...read,
      body: ruleCodec(object({ ...ofTenant, workspace: { rule: text } })),
      outcomes: { succeeded: ruleCodec(view), 'not-found': none },
    },
    /** One more directory of the same resource becomes an instance. Nothing in the directory is touched. */
    associate: {
      ...commit,
      body: ruleCodec(object(association)),
      outcomes: {
        succeeded: associated,
        'no-change': associated,
        invalid: refused,
        conflict: none,
      },
    },
    'query-associate': {
      ...read,
      body: ruleCodec(object(association)),
      outcomes: { succeeded: associated, 'not-committed': none },
    },
    dissociate: onInstance.change,
    'query-dissociate': onInstance.query,
    'grant-participation': onTarget.change,
    'query-grant-participation': onTarget.query,
    'grant-admin': onTarget.change,
    'query-grant-admin': onTarget.query,
    'revoke-admin': onTarget.change,
    'query-revoke-admin': onTarget.query,
    remove: onTarget.change,
    'query-remove': onTarget.query,
    leave: onSelf.change,
    'query-leave': onSelf.query,
    destroy: onSelf.change,
    'query-destroy': onSelf.query,
    'list-files': ofFiles(
      { after: { rule: string, optional: true }, limit: { rule: count, optional: true } },
      object({
        entries: { rule: array(fileEntry) },
        skipped: { rule: skipped },
        next: { rule: nullable(string) },
      }),
    ),
    'look-at-file': ofFiles(
      {},
      oneOf(
        object({ ignored, ...fileLook }),
        object({ ignored, ...directoryLook }),
        object({ ignored, ...linkLook }),
      ),
    ),
    'read-file': ofFiles(
      { from: { rule: count, optional: true }, limit: { rule: count, optional: true } },
      object({
        version: { rule: text },
        bytes: { rule: count },
        from: { rule: count },
        part: { rule: { kind: 'bytes' } },
      }),
    ),
    'find-files': ofFiles(
      {
        pattern: { rule: pattern },
        ignoreCase: { rule: { kind: 'boolean' }, optional: true },
        everything: { rule: { kind: 'boolean' }, optional: true },
        after: { rule: position, optional: true },
        limit: { rule: count, optional: true },
      },
      object({
        hits: { rule: array(hit) },
        skipped: { rule: skipped },
        end: {
          rule: oneOf(
            object({ kind: kind('complete') }),
            object({
              kind: kind('more'),
              after: { rule: position },
              stopped: { rule: literal('hits', 'entries', 'time') },
            }),
          ),
        },
      }),
    ),
  },
  observations: {
    /** A frame says files of the instance may have changed, and which when that is known. The observer reads again. */
    'observe-files': {
      identity: 'login',
      since: 2,
      open: ruleCodec(object({ ...ofTenant, workspace: { rule: text }, instance: { rule: text } })),
      frame: ruleCodec(object({ kind: kind('changed'), change: { rule: change, optional: true } })),
      ends: [],
    },
  },
})

export type WorkspaceProtocol = typeof workspaceProtocol
export type WorkspaceSummaryBody = RuleValue<typeof summary>
export type WorkspaceViewBody = RuleValue<typeof view>
export type WorkspaceInstanceBody = RuleValue<typeof instance>
export type WorkspaceFileEntryBody = RuleValue<typeof fileEntry>
export type WorkspaceFileHitBody = RuleValue<typeof hit>
export type WorkspaceFileChangeBody = RuleValue<typeof change>
