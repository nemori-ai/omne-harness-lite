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
const saving = {
  rule: oneOf(
    object({ kind: kind('offered') }),
    object({
      kind: kind('absent'),
      why: {
        rule: literal(
          'platform',
          'file-system',
          'nowhere-to-keep',
          'no-access',
          'too-large',
          'shared',
        ),
      },
    }),
  ),
  optional: true,
  since: 3,
} as const

const known5 = { optional: true, since: 5 } as const
const looked = oneOf(
  object({
    ignored,
    saving,
    ...fileLook,
    mark: { rule: text, ...known5 },
    spelled: { rule: string, ...known5 },
  }),
  object({ ignored, saving, ...directoryLook }),
  object({ ignored, ...linkLook }),
)

const ofFiles = <const F extends Fields, const R extends Rule>(asked: F, answered: R) => ({
  ...read,
  since: 2,
  body: ruleCodec(object({ ...ofFile, ...asked })),
  outcomes: { succeeded: ruleCodec(answered), 'not-found': noFile, invalid: refused },
})

const move = object({ from: { rule: string }, to: { rule: string } })
const known = literal('person', 'agent')
const change = object({
  files: { rule: array(string) },
  moved: { rule: array(move) },
  by: {
    rule: oneOf(
      object({
        kind: kind('named'),
        name: { rule: string },
        who: { rule: known, optional: true, since: 3 },
      }),
      object({ kind: kind('another-participant') }),
      object({ kind: kind('unknown') }),
    ),
  },
})

const recordedFile = oneOf(
  object({ kind: kind('written'), path: { rule: string }, version: { rule: nullable(text) } }),
  object({ kind: kind('removed'), path: { rule: string } }),
  object({ kind: kind('moved'), from: { rule: string }, path: { rule: string } }),
)
const recorded = object({
  position: { rule: count },
  by: { rule: object({ kind: { rule: literal('person', 'agent', 'another-participant') } }) },
  files: { rule: array(recordedFile) },
})

const ofInstance = { ...ofTenant, workspace: { rule: text }, instance: { rule: text } } as const
const bytes = { kind: 'bytes' } as const
const writeName = {
  operation: { rule: object({ id: { rule: text }, atMs: { rule: count } }) },
} as const
const given = oneOf(
  object({ kind: kind('whole'), bytes: { rule: bytes } }),
  object({ kind: kind('parts'), count: { rule: count }, version: { rule: text } }),
)
const seen = oneOf(
  object({ kind: kind('file'), version: { rule: text } }),
  object({ kind: kind('directory'), modifiedMs }),
)
const fileWrite = oneOf(
  object({
    kind: kind('put'),
    content: { rule: given },
    over: { rule: nullable(text) },
  }),
  object({ kind: kind('make-directory') }),
  object({ kind: kind('move'), to: { rule: string }, seen: { rule: seen } }),
  object({ kind: kind('remove'), seen: { rule: seen } }),
)
const wrote = {
  version: { rule: nullable(text) },
  overwritten: { rule: nullable(text) },
  leftover: { rule: nullable(text) },
} as const
const inTheWay = {
  path: { rule: string },
  present: { rule: nullable(text) },
  overwritten: { rule: nullable(text) },
} as const
const noRoom = oneOf(
  object({ what: kind('disk') }),
  object({ what: kind('overwritten'), freesAtMs: { rule: count } }),
  object({ what: kind('too-large-to-keep'), mostBytes: { rule: count } }),
)
const forgotten = { afterMs: { rule: count } } as const
const role = { rule: literal('content', 'base', 'left', 'right') } as const
const partsWanted = [
  object({ why: kind('parts-missing'), of: role, missing: { rule: array(count) } }),
  object({ why: kind('parts-unseen'), of: role }),
] as const
const end = oneOf(
  object({ kind: kind('written'), ...wrote }),
  object({ kind: kind('conflict'), ...inTheWay }),
  object({ kind: kind('refused'), reason: { rule: text } }),
  object({ kind: kind('full'), room: { rule: noRoom } }),
  object({ kind: { rule: literal('absent', 'unavailable') } }),
  object({
    kind: kind('unknown'),
    overwritten: { rule: nullable(text) },
    leftover: { rule: nullable(text) },
  }),
  object({ kind: kind('instance-unavailable'), reason: { rule: text } }),
)
const span = object({ start: { rule: count }, count: { rule: count } })
const spans = { base: { rule: span }, left: { rule: span }, right: { rule: span } } as const
const by = { rule: literal('left', 'right', 'both') } as const

const boolean = { kind: 'boolean' } as const
const pluginNamed = { plugin: { rule: text }, version: { rule: text } } as const
const stocked = object({
  ...pluginNamed,
  title: { rule: string },
  standing: { rule: literal('absent', 'held', 'disabled', 'other') },
})
const conventionStanding = oneOf(
  object({ kind: kind('in-effect'), isThere: { rule: boolean }, title: { rule: string } }),
  object({
    kind: kind('not-installed'),
    isThere: { rule: boolean },
    stocked: { rule: nullable(stocked) },
  }),
  object({ kind: kind('conflict'), by: { rule: array(text) } }),
  object({ kind: kind('uninterpreted'), reason: { rule: string } }),
)
const conventionHere = object({
  path: { rule: string },
  convention: { rule: text },
  writtenIn: { rule: literal('shared', 'local') },
  standing: { rule: conventionStanding },
})
const unreadableFile = {
  kind: kind('unreadable'),
  file: { rule: string },
  reason: { rule: string },
} as const
const refusedFile = {
  kind: kind('file-refused'),
  file: { rule: string },
  refused: { rule: text },
} as const
const proposal = object({
  path: { rule: string },
  convention: { rule: text },
  title: { rule: string },
  offer: { rule: string },
  from: { rule: nullable(object(pluginNamed)) },
})
const conventionsHere = object({
  declared: {
    rule: oneOf(
      object({
        kind: kind('read'),
        directories: { rule: array(conventionHere) },
        total: { rule: count },
      }),
      object(unreadableFile),
      object(refusedFile),
    ),
  },
  proposed: { rule: array(proposal) },
})
const declaration = ruleCodec(
  object({
    ...ofFile,
    ...writeName,
    act: { rule: literal('follow', 'withdraw', 'not-here') },
    convention: { rule: text },
    into: { rule: literal('shared', 'local') },
    install: { rule: nullable(object(pluginNamed)) },
  }),
)
const aside = {
  aside: {
    rule: array(object({ what: { rule: literal('overwritten', 'leftover') }, id: { rule: text } })),
  },
} as const
const notDeclared = oneOf(
  object({
    why: kind('not-installed'),
    reason: {
      rule: literal(
        'disabled',
        'held-other',
        'other-version',
        'not-stocked',
        'denied',
        'refused',
        'unavailable',
      ),
    },
    detail: { rule: nullable(string) },
  }),
  object({
    why: kind('not-declared'),
    isInstalled: { rule: boolean },
    because: {
      rule: oneOf(
        object({ kind: { rule: literal('conflict', 'overridden', 'unavailable') } }),
        object(unreadableFile),
        object(refusedFile),
        object({ kind: kind('not-editable'), file: { rule: string } }),
        object({ kind: kind('refused'), reason: { rule: text } }),
        object({ kind: kind('full'), room: { rule: noRoom } }),
      ),
    },
    ...aside,
  }),
  object({ why: kind('forgotten'), ...forgotten }),
  object({ why: kind('ahead'), nowMs: { rule: count } }),
)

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
    'look-at-file': ofFiles({}, looked),
    'seek-file': {
      ...ofFiles(
        { mark: { rule: text } },
        object({ path: { rule: nullable(string) }, isWhole: { rule: { kind: 'boolean' } } }),
      ),
      since: 5,
    },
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
    'write-file': {
      ...commit,
      since: 3,
      limit: 'input',
      body: ruleCodec(object({ ...ofFile, ...writeName, write: { rule: fileWrite } })),
      outcomes: {
        succeeded: ruleCodec(object(wrote)),
        conflict: ruleCodec(object(inTheWay)),
        limited: ruleCodec(noRoom),
        'not-found': noFile,
        invalid: refused,
        /** This delivery did nothing. After `forgotten`, whether one before it did cannot be told here. */
        'not-committed': ruleCodec(
          oneOf(
            object({ why: kind('asked-before') }),
            object({ why: kind('forgotten'), ...forgotten }),
            object({ why: kind('ahead'), nowMs: { rule: count } }),
            ...partsWanted,
          ),
        ),
      },
    },
    'query-write-file': {
      ...read,
      since: 3,
      body: ruleCodec(object({ ...ofInstance, ...writeName })),
      outcomes: {
        succeeded: ruleCodec(
          oneOf(
            object({ kind: kind('ended'), end: { rule: end } }),
            object({ kind: kind('never-seen') }),
            object({ kind: kind('forgotten'), ...forgotten }),
          ),
        ),
        'not-found': noFile,
        invalid: refused,
      },
    },
    'send-file-part': {
      ...commit,
      since: 3,
      limit: 'input',
      body: ruleCodec(
        object({
          ...ofInstance,
          ...writeName,
          of: role,
          index: { rule: count },
          version: { rule: text },
          bytes: { rule: bytes },
        }),
      ),
      outcomes: {
        succeeded: none,
        conflict: ruleCodec(object({ why: { rule: literal('other-bytes', 'too-late') } })),
        limited: none,
        'not-found': noFile,
        invalid: refused,
      },
    },
    'merge-files': {
      ...read,
      since: 3,
      limit: 'input',
      body: ruleCodec(
        object({
          ...ofInstance,
          ...writeName,
          base: { rule: given },
          left: { rule: given },
          right: { rule: given },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          oneOf(
            object({
              kind: kind('merged'),
              version: { rule: text },
              bytes: { rule: count },
              changes: { rule: array(object({ ...spans, by, merged: { rule: span } })) },
            }),
            object({
              kind: kind('overlapping'),
              overlaps: { rule: array(object(spans)) },
              changes: { rule: array(object({ ...spans, by })) },
            }),
            object({ kind: kind('not-lines') }),
          ),
        ),
        unsupported: refused,
        'not-committed': ruleCodec(oneOf(...partsWanted)),
        'not-found': noFile,
        invalid: refused,
      },
    },
    'read-overwritten': {
      ...read,
      since: 3,
      body: ruleCodec(
        object({
          ...ofInstance,
          overwritten: { rule: text },
          from: { rule: count, optional: true },
          limit: { rule: count, optional: true },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({
            version: { rule: text },
            bytes: { rule: count },
            from: { rule: count },
            part: { rule: bytes },
            path: { rule: string },
            atMs: { rule: count },
          }),
        ),
        'not-found': noFile,
        invalid: refused,
      },
    },
    'read-changes': {
      ...read,
      since: 3,
      body: ruleCodec(object({ ...ofInstance, after: { rule: count } })),
      outcomes: {
        succeeded: ruleCodec(
          object({
            changes: { rule: array(recorded) },
            position: { rule: count },
            isAll: { rule: { kind: 'boolean' } },
            isWhole: { rule: { kind: 'boolean' } },
          }),
        ),
        'not-found': noFile,
      },
    },
    'read-conventions': {
      ...read,
      since: 4,
      limit: 'input',
      body: ruleCodec(object({ ...ofInstance, lookedAt: { rule: array(string) } })),
      outcomes: {
        succeeded: ruleCodec(conventionsHere),
        'not-found': noFile,
        invalid: refused,
      },
    },
    'declare-convention': {
      ...commit,
      since: 4,
      body: declaration,
      outcomes: {
        succeeded: ruleCodec(object({ changed: { rule: boolean }, ...aside })),
        'not-committed': ruleCodec(notDeclared),
        'not-found': noFile,
        invalid: refused,
      },
    },
    'query-declare-convention': {
      ...read,
      since: 4,
      body: declaration,
      outcomes: {
        succeeded: ruleCodec(
          oneOf(
            object({ kind: kind('declared'), ...aside }),
            object({ kind: kind('unknown') }),
            object({
              kind: kind('not-declared'),
              isInstalled: { rule: nullable(boolean) },
              ...aside,
            }),
          ),
        ),
        'not-found': noFile,
        invalid: refused,
      },
    },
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
export type WorkspaceFileLookBody = RuleValue<typeof looked>
export type WorkspaceFileEntryBody = RuleValue<typeof fileEntry>
export type WorkspaceFileHitBody = RuleValue<typeof hit>
export type WorkspaceFileChangeBody = RuleValue<typeof change>
export type WorkspaceRecordedChangeBody = RuleValue<typeof recorded>
export type WorkspaceConventionHereBody = RuleValue<typeof conventionHere>
export type WorkspaceConventionProposalBody = RuleValue<typeof proposal>
export type WorkspaceConventionsBody = RuleValue<typeof conventionsHere>
