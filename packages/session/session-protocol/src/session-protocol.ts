import { inputRefusal, mentions } from './mention-rules.ts'
import { mentionReads } from './mention-search-rules.ts'
import { defineProtocol, ruleCodec, type Rule, type RuleValue } from '@omne-harness/public-contract'
import { historyEntryPart, historyPage, readHistory, readHistoryEntry } from './history-rules.ts'
import { touchedAnswer, touchedFile } from './touched-rules.ts'
import {
  rewordSearch,
  searchHistory,
  searchInvalid,
  searchPage,
  searchWords,
} from './search-rules.ts'
import { sessionSettingOperations } from './setting-rules.ts'
import {
  listedWorkspaces,
  refusedResource,
  resource,
  resourceSelection,
  seenSelection,
} from './resource-rules.ts'
import {
  anyText,
  boolean,
  instant,
  json,
  literal,
  nullable,
  object,
  session,
  target,
  tenant,
  text,
  type Fields,
} from './rules.ts'

const loginRead = {
  identity: 'login',
  effect: 'read',
  limit: 'small',
  countsAsAccess: true,
} as const
const seen = object({
  command: { rule: nullable(text) },
  references: { rule: { kind: 'array', item: text, max: 64 } },
})
const commandOperation = object({
  name: { rule: text },
  outcome: { rule: text },
  detail: { rule: nullable(text) },
})
export const REASONING_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
const effort = { kind: 'literal', values: REASONING_EFFORTS, later: { max: 22 } } as const

const modelSelection = {
  model: { rule: text },
  reasoningEffort: { rule: effort, optional: true, since: 2 },
} as const

const producer = object({ kind: { rule: literal('model', 'tool') }, call: { rule: text } })
const toolCall = object({ kind: { rule: literal('tool') }, call: { rule: text } })
const backgroundAnswer = object({
  kind: { rule: literal('requested', 'background') },
  controlId: { rule: text },
  producer: { rule: toolCall },
})
const callLabel = object({
  intent: { rule: nullable(anyText) },
  tool: { rule: text },
  command: { rule: nullable(text) },
  preview: { rule: anyText },
})
// One call in the background as every reader sees it: its short number, label and state now.
const backgroundCall = object({
  id: { rule: text },
  producer: { rule: toolCall },
  label: { rule: callLabel },
  source: { rule: literal('launched', 'control', 'threshold', 'foreground-limit') },
  status: { rule: literal('queued', 'running', 'ended-pending', 'stopping', 'unknown') },
  stop: {
    rule: nullable(
      object({
        initiator: { rule: literal('user', 'agent', 'system') },
        reason: { rule: nullable(anyText) },
        progress: { rule: literal('requested', 'accepted', 'proven') },
      }),
    ),
  },
  lastLine: { rule: nullable(anyText) },
  openedIn: {
    rule: nullable(object({ workspace: { rule: text }, instance: { rule: text } })),
    optional: true,
    since: 27,
  },
})
const backgroundCalls = object({
  calls: { rule: { kind: 'array', item: backgroundCall } },
})
const terminalSource = object({
  owner: { rule: text },
  record: { rule: text },
  revision: { rule: text },
  digest: { rule: text },
})

function controlAnswer<const T extends Fields, const R extends Rule>(controlled: T, terminal: R) {
  return {
    kind: 'one-of',
    rules: [
      object({ kind: { rule: literal('requested') }, controlId: { rule: text }, ...controlled }),
      object({
        kind: { rule: literal('ended') },
        controlId: { rule: text },
        ...controlled,
        terminal: { rule: terminal },
      }),
    ],
  } as const
}

const empty = ruleCodec(object({}))
const limited = ruleCodec(
  object({
    resource: { rule: literal('pending-inputs', 'input-bytes') },
    limit: { rule: { kind: 'positive-integer' } },
    mention: { rule: { kind: 'count' }, optional: true, since: 31 },
  }),
)

const relation = literal('main', 'child', 'handoff')
const attendance = literal('attended', 'unattended')
const page = {
  tenant: { rule: tenant },
  cursor: { rule: nullable(text) },
  limit: { rule: { kind: 'positive-integer' }, optional: true },
  relation: { rule: nullable(relation), optional: true },
  parent: { rule: nullable(session), optional: true },
  attendance: { rule: nullable(attendance), optional: true },
  definition: { rule: nullable(text), optional: true },
  conversations: { rule: boolean, optional: true, since: 17 },
  workspace: { rule: nullable(text), optional: true, since: 24 },
} as const
const listSessions = object({
  ...page,
  pinnedFirst: { rule: boolean, optional: true, since: 23 },
  withWorkspaces: { rule: boolean, optional: true, since: 24 },
  titleContains: { rule: nullable(anyText), optional: true, since: 34 },
})
// The archived list narrows by archive time (from inclusive, to exclusive), by how, by title text.
const listArchivedSessions = object({
  ...page,
  from: { rule: nullable(instant), optional: true },
  to: { rule: nullable(instant), optional: true },
  by: { rule: nullable(literal('person', 'auto', 'parent')), optional: true },
  titleContains: { rule: nullable(anyText), optional: true },
})

// What a session is to others. A server that does not know these yet leaves them out, so each is optional.
const standing = {
  relation: { rule: relation, optional: true },
  parent: { rule: nullable(session), optional: true },
  origin: { rule: nullable(session), optional: true },
  root: { rule: session, optional: true },
  depth: { rule: { kind: 'count' }, optional: true },
  attendance: { rule: attendance, optional: true },
  definition: { rule: text, optional: true },
  workspaces: { rule: listedWorkspaces, optional: true, since: 24 },
} as const
const sessionItem = {
  session: { rule: session },
  createdAt: { rule: nullable(instant) },
  lastActivityAt: { rule: nullable(instant) },
  lifecycle: { rule: literal('initializing', 'dormant', 'active', 'frozen', 'archived') },
  title: { rule: nullable(anyText) },
  pinned: { rule: boolean, optional: true, since: 23 },
  backgroundCalls: { rule: { kind: 'count' }, optional: true, since: 23 },
  ...standing,
} as const
const listOf = <const F extends Fields, const G extends Fields>(item: F, more: G) =>
  object({
    ...more,
    sessions: { rule: { kind: 'array', item: object(item) } },
    next: { rule: nullable(text) },
    completeness: { rule: literal('complete', 'partial') },
  })
// Beside the page: every workspace the listed sessions work in, when it is asked for.
const sessionList = listOf(sessionItem, {
  workspaces: { rule: listedWorkspaces, optional: true, since: 24 },
  moreWorkspaces: { rule: boolean, optional: true, since: 24 },
})
const archivedList = listOf(
  {
    ...sessionItem,
    archivedAt: { rule: nullable(instant) },
    archivedBy: { rule: nullable(literal('person', 'auto', 'parent')) },
  },
  {},
)

// Archiving an archived session, or unarchiving one that is not, answers so; it is not refused.
const archiveAnswer = {
  kind: 'one-of',
  rules: [
    object({
      kind: { rule: literal('archived') },
      controlId: { rule: text },
      runs: { rule: { kind: 'count' } },
      backgroundCalls: { rule: { kind: 'count' } },
    }),
    object({ kind: { rule: literal('already-archived') }, controlId: { rule: text } }),
  ],
} as const
const unarchiveAnswer = object({
  kind: { rule: literal('unarchived', 'not-archived') },
  controlId: { rule: text },
})

// The permission handling mode now, with the permission revision it stands at.
const permissionModeValue = literal('never', 'auto_permission', 'bypass-permissions')
const permissionMode = object({
  mode: { rule: permissionModeValue },
  revision: { rule: text },
})

const deliveredFiles = object({
  upper: { rule: anyText },
  files: {
    rule: {
      kind: 'array',
      item: object({
        message: { rule: text },
        block: { rule: text },
        revision: { rule: anyText },
        content: { rule: json },
      }),
    },
  },
})

const waiting = object({
  waiting: {
    rule: nullable(
      object({
        run: { rule: text },
        pending: { rule: { kind: 'count' } },
        cause: {
          rule: nullable(
            object({
              kind: { rule: text },
              detail: { rule: nullable(text) },
              fault: {
                rule: nullable(
                  object({
                    cause: { rule: text },
                    upstreamStatus: { rule: nullable(text) },
                    throttled: { rule: boolean },
                  }),
                ),
                optional: true,
                since: 5,
              },
              interruptions: { rule: { kind: 'count' }, optional: true, since: 19 },
            }),
          ),
        },
      }),
    ),
  },
})

const position = { kind: 'revision' } as const
const run = { rule: text } as const
const pendingInput = object({
  input: { rule: text },
  position: { rule: position },
  source: { rule: object({ name: { rule: text }, label: { rule: text } }) },
  role: { rule: literal('user', 'system_reminder') },
  wakes: { rule: boolean },
  preview: { rule: anyText },
})
const readPending = object({
  ...target,
  after: { rule: nullable(position) },
  limit: { rule: { kind: 'page-limit' } },
})
const pendingPage = object({
  inputs: { rule: { kind: 'array', item: pendingInput } },
  next: { rule: nullable(position) },
})
const waitingCalls = object({
  calls: {
    rule: {
      kind: 'array',
      item: object({
        card: { rule: terminalSource },
        action: { rule: nullable(text) },
        passage: { rule: text },
        position: { rule: text },
        run: { rule: nullable(text) },
      }),
    },
  },
})
export const RUN_OUTCOMES = ['completed', 'failed', 'cancelled', 'handed-off'] as const
export type RunOutcome = (typeof RUN_OUTCOMES)[number]
const inputFate = object({
  fate: {
    rule: {
      kind: 'one-of',
      rules: [
        object({
          kind: { rule: literal('pending') },
          returnedFrom: { rule: nullable(text) },
        }),
        object({ kind: { rule: literal('taken') }, run }),
        object({
          kind: { rule: literal('answered') },
          run,
          terminal: { rule: literal('active', 'completed', 'failed', 'cancelled') },
        }),
        object({
          kind: { rule: literal('settled') },
          by: { rule: literal('cancelled', 'archived', 'frozen') },
          run: { rule: nullable(text) },
        }),
        object({ kind: { rule: literal('refused') }, reason: { rule: anyText } }),
      ],
    },
  },
})

const modelOutput = { rule: literal('model-output-v1') } as const
const projected = <const K extends string>(kind: K) =>
  object({ kind: { rule: literal(kind) }, projection: modelOutput, value: { rule: json } })

const observeSessionOpen = object(target)
// How far the real dispatches of the main call got, as the Model states it.
const dispatchProgress = object({
  allowed: { rule: { kind: 'count' } },
  made: { rule: { kind: 'count' } },
  last: {
    rule: nullable(object({ cause: { rule: text }, upstreamStatus: { rule: nullable(text) } })),
  },
  notBefore: { rule: nullable(text) },
})
const observeSessionFrame = {
  kind: 'one-of',
  rules: [
    object({
      kind: { rule: literal('state') },
      run: { rule: nullable(text) },
      revision: { rule: anyText },
      phase: { rule: nullable(text) },
      attempts: { rule: dispatchProgress, optional: true },
      target: { rule: nullable(object({ projection: modelOutput })) },
    }),
    object({
      kind: { rule: literal('snapshot') },
      projection: modelOutput,
      value: { rule: json },
      anchor: { rule: anyText, optional: true, since: 14 },
      part: {
        rule: object({ text: { rule: anyText }, last: { rule: boolean } }),
        optional: true,
        since: 18,
      },
    }),
    projected('delta'),
    object({
      kind: { rule: literal('gap') },
      reason: { rule: literal('buffer', 'source-history') },
    }),
    object({ kind: { rule: literal('refreshing') } }),
  ],
} as const

export type ObserveSessionOpen = RuleValue<typeof observeSessionOpen>
export type ObserveSessionFrame = RuleValue<typeof observeSessionFrame>

const blockPosition = object({ message: { rule: text }, block: { rule: text } })

const loopRefusal = literal('unknown-name', 'disabled', 'not-allowed', 'unfit')

export const sessionProtocol = defineProtocol({
  name: 'session',
  major: 2,
  operations: {
    'create-session': {
      identity: 'acting-tenant',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(
        object({
          createCallId: { rule: text },
          definition: { rule: text, optional: true },
          model: { rule: text, optional: true },
          resource: { rule: resource, optional: true },
          purpose: { rule: anyText },
          loop: { rule: text, optional: true, since: 8 },
          reasoningEffort: { ...modelSelection.reasoningEffort, since: 9 },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(object({ session: { rule: session }, recovered: { rule: boolean } })),
        limited,
        invalid: ruleCodec(
          object({
            definition: {
              rule: object({ reason: { rule: literal('not-master') } }),
              optional: true,
              since: 26,
            },
            loop: {
              rule: object({ reason: { rule: loopRefusal }, detail: { rule: nullable(anyText) } }),
              optional: true,
              since: 8,
            },
            model: {
              rule: object({
                reason: { rule: literal('unsupported-effort', 'effort-without-model') },
              }),
              optional: true,
              since: 9,
            },
            field: { rule: text, optional: true, since: 15 },
            reason: { rule: anyText, optional: true, since: 15 },
            resource: {
              rule: object({ reason: { rule: refusedResource } }),
              optional: true,
              since: 24,
            },
          }),
        ),
        conflict: empty,
      },
      countsAsAccess: true,
    },
    'query-create-session': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object({ tenant: { rule: tenant }, createCallId: { rule: text } })),
      outcomes: { succeeded: ruleCodec(object({ session: { rule: session } })), unknown: true },
      countsAsAccess: true,
    },
    'send-input': {
      identity: 'login',
      effect: 'commit',
      limit: 'input',
      body: ruleCodec(
        object({
          ...target,
          acceptId: { rule: text },
          inputId: { rule: text },
          message: { rule: { kind: 'user-message' } },
          seen: { rule: seen, optional: true, since: 3 },
          mentions,
          afterRun: { rule: literal('yes'), optional: true, since: 3 },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({
            recovered: { rule: boolean },
            operation: { rule: commandOperation, optional: true, since: 3 },
          }),
        ),
        limited,
        invalid: inputRefusal,
        archived: empty,
        frozen: empty,
        conflict: empty,
      },
      countsAsAccess: true,
    },
    // An urgent input: it releases the foreground wait of the Run there, or is taken as ordinary.
    'interrupt-input': {
      identity: 'login',
      effect: 'commit',
      limit: 'input',
      body: ruleCodec(
        object({
          ...target,
          acceptId: { rule: text },
          inputId: { rule: text },
          message: { rule: { kind: 'user-message' } },
          seen: { rule: seen, optional: true, since: 3 },
          mentions,
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({
            recovered: { rule: boolean },
            as: { rule: literal('interrupt', 'ordinary') },
            operation: { rule: commandOperation, optional: true, since: 3 },
          }),
        ),
        limited,
        invalid: inputRefusal,
        archived: empty,
        frozen: empty,
        conflict: empty,
      },
      countsAsAccess: true,
    },
    'query-send-input': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object({ ...target, acceptId: { rule: text } })),
      outcomes: {
        succeeded: ruleCodec(object({ command: { rule: boolean, optional: true, since: 31 } })),
        'not-committed': empty,
        unknown: true,
      },
      countsAsAccess: true,
    },
    'withdraw-input': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(object({ ...target, acceptId: { rule: text } })),
      outcomes: {
        succeeded: ruleCodec(
          object({
            kind: { rule: literal('withdrawn', 'already-accepted') },
            recovered: { rule: boolean },
          }),
        ),
      },
      countsAsAccess: true,
      since: 7,
    },
    'read-history': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(readHistory),
      outcomes: { succeeded: ruleCodec(historyPage), invalid: empty },
      countsAsAccess: true,
    },
    'read-waiting': {
      ...loginRead,
      body: ruleCodec(object(target)),
      outcomes: { succeeded: ruleCodec(waiting), invalid: empty },
    },
    'read-pending': {
      ...loginRead,
      body: ruleCodec(readPending),
      outcomes: { succeeded: ruleCodec(pendingPage), invalid: empty },
    },
    'list-delivered-files': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object(target)),
      outcomes: { succeeded: ruleCodec(deliveredFiles), invalid: empty },
      countsAsAccess: true,
      since: 12,
    },
    'read-touched-file': {
      ...loginRead,
      body: ruleCodec(object({ ...target, ...touchedFile })),
      outcomes: { succeeded: ruleCodec(touchedAnswer), invalid: empty },
      since: 29,
    },
    ...mentionReads,
    ...sessionSettingOperations,
    'read-waiting-calls': {
      ...loginRead,
      body: ruleCodec(object(target)),
      outcomes: { succeeded: ruleCodec(waitingCalls), invalid: empty },
    },
    'read-input-fate': {
      ...loginRead,
      body: ruleCodec(object({ ...target, inputId: { rule: text } })),
      outcomes: { succeeded: ruleCodec(inputFate), invalid: empty },
    },
    'search-history': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(searchHistory),
      outcomes: {
        succeeded: ruleCodec(searchPage),
        invalid: ruleCodec(searchInvalid),
        limited: empty,
      },
      countsAsAccess: true,
    },
    // Other words for what is looked for, in the languages the sessions are titled in: a model is asked.
    'reword-search': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(rewordSearch),
      outcomes: { succeeded: ruleCodec(searchWords) },
      countsAsAccess: true,
      since: 36,
    },
    'list-sessions': {
      ...loginRead,
      body: ruleCodec(listSessions),
      outcomes: { succeeded: ruleCodec(sessionList), invalid: empty },
    },
    'list-archived-sessions': {
      ...loginRead,
      body: ruleCodec(listArchivedSessions),
      outcomes: { succeeded: ruleCodec(archivedList), invalid: empty },
    },
    'archive-session': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(object({ ...target, controlId: { rule: text } })),
      outcomes: { succeeded: ruleCodec(archiveAnswer), invalid: empty, conflict: empty },
      countsAsAccess: true,
    },
    'unarchive-session': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(object({ ...target, controlId: { rule: text } })),
      outcomes: { succeeded: ruleCodec(unarchiveAnswer), invalid: empty, conflict: empty },
      countsAsAccess: true,
    },
    'read-permission-mode': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object(target)),
      outcomes: { succeeded: ruleCodec(permissionMode), invalid: empty },
      countsAsAccess: true,
    },
    'change-permission-mode': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(
        object({
          ...target,
          mode: { rule: permissionModeValue },
          expectedRevision: { rule: text },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(permissionMode),
        'no-change': ruleCodec(permissionMode),
        conflict: empty,
        invalid: empty,
      },
      countsAsAccess: true,
    },
    'cancel-run': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(
        object({
          ...target,
          controlId: { rule: text },
          run: { rule: text },
          urgency: { rule: literal('graceful', 'force') },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          controlAnswer(
            { run: { rule: text } },
            object({
              outcome: { rule: literal(...RUN_OUTCOMES) },
              source: { rule: terminalSource },
            }),
          ),
        ),
        invalid: empty,
        conflict: empty,
        'not-found': empty,
      },
      countsAsAccess: true,
    },
    'stop-call': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(
        object({
          ...target,
          controlId: { rule: text },
          producer: { rule: producer },
          reason: { rule: nullable(anyText), optional: true },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          controlAnswer(
            { producer: { rule: producer } },
            object({
              version: { rule: text },
              outcome: {
                rule: literal('completed', 'failed', 'interrupted', 'unavailable', 'no-response'),
              },
              source: { rule: terminalSource },
            }),
          ),
        ),
        invalid: empty,
        conflict: empty,
        'not-found': empty,
        unsupported: empty,
      },
      countsAsAccess: true,
    },
    'background-call': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(
        object({ ...target, controlId: { rule: text }, producer: { rule: toolCall } }),
      ),
      outcomes: { succeeded: ruleCodec(backgroundAnswer), invalid: empty, conflict: empty },
      countsAsAccess: true,
    },
    'list-background-calls': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object(target)),
      outcomes: { succeeded: ruleCodec(backgroundCalls), invalid: empty },
      countsAsAccess: true,
    },
    'retry-run': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(object({ ...target, controlId: { rule: text }, run: { rule: text } })),
      outcomes: {
        succeeded: ruleCodec(object({ recovered: { rule: boolean } })),
        invalid: empty,
        archived: empty,
        frozen: empty,
        'not-found': empty,
        'no-change': empty,
        conflict: empty,
      },
      countsAsAccess: true,
    },
    'select-model': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(object({ ...target, controlId: { rule: text }, ...modelSelection })),
      outcomes: {
        succeeded: ruleCodec(
          object({
            controlId: { rule: text },
            ...modelSelection,
            credential: { rule: literal('available', 'missing', 'unknown') },
          }),
        ),
        invalid: ruleCodec(
          object({
            reason: {
              rule: literal('unknown-name', 'withdrawn', 'excluded', 'modality', 'locked', 'scope'),
            },
            detail: { rule: literal('unsupported-effort'), optional: true, since: 2 },
            blocks: { rule: { kind: 'array', item: blockPosition, max: 16 }, optional: true },
          }),
        ),
        archived: empty,
        frozen: empty,
        'not-found': empty,
        conflict: empty,
      },
      countsAsAccess: true,
    },
    'select-resource': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      byPerson: true,
      body: ruleCodec(
        object({
          ...target,
          controlId: { rule: text },
          resource: { rule: nullable(resource) },
          seen: { rule: seenSelection, optional: true, since: 24 },
          frees: { rule: { kind: 'array', item: text }, optional: true, since: 27 },
          emptied: { rule: boolean, optional: true, since: 27 },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({ controlId: { rule: text }, directory: { rule: nullable(text) } }),
        ),
        invalid: ruleCodec(object({ reason: { rule: refusedResource } })),
        archived: empty,
        frozen: empty,
        'not-found': empty,
        conflict: empty,
      },
      countsAsAccess: true,
    },
    'read-resource-selection': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object(target)),
      outcomes: {
        succeeded: ruleCodec(resourceSelection),
        'not-found': empty,
      },
      countsAsAccess: true,
    },
    'reload-session': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(object({ ...target, controlId: { rule: text } })),
      outcomes: {
        succeeded: ruleCodec(
          object({ kind: { rule: literal('handed-over', 'adopted', 'no-change') } }),
        ),
        invalid: ruleCodec(object({ reason: { rule: anyText } })),
        archived: empty,
        frozen: ruleCodec(object({ capability: { rule: nullable(text) } })),
        conflict: ruleCodec(
          object({ reason: { rule: literal('cancelled', 'not-current', 'changed') } }),
        ),
      },
      countsAsAccess: true,
      since: 4,
    },
    'compact-session': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(object({ ...target, controlId: { rule: text } })),
      outcomes: {
        succeeded: ruleCodec(
          object({
            kind: { rule: literal('accepted', 'already', 'recalled') },
            starts: {
              rule: nullable(literal('compact-only-run', 'before-next-request', 'after-this-run')),
            },
          }),
        ),
        archived: empty,
        frozen: ruleCodec(object({ capability: { rule: nullable(text) } })),
        conflict: ruleCodec(object({ reason: { rule: literal('changed') } })),
      },
      countsAsAccess: true,
      since: 13,
    },
    'read-model-selection': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object(target)),
      outcomes: {
        succeeded: ruleCodec(object({ ...modelSelection, revision: { rule: anyText } })),
        invalid: empty,
      },
      countsAsAccess: true,
    },
    'select-loop': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(
        object({ ...target, controlId: { rule: text }, loop: { rule: nullable(text) } }),
      ),
      outcomes: {
        succeeded: ruleCodec(object({ controlId: { rule: text }, loop: { rule: nullable(text) } })),
        'no-change': ruleCodec(object({ loop: { rule: nullable(text) } })),
        invalid: ruleCodec(
          object({
            reason: { rule: literal('unknown-name', 'disabled') },
            detail: { rule: nullable(anyText) },
            refusal: { rule: loopRefusal, optional: true, since: 8 },
          }),
        ),
        archived: empty,
        frozen: empty,
        'not-found': empty,
        conflict: empty,
      },
      countsAsAccess: true,
      since: 6,
    },
    'read-loop-selection': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object(target)),
      outcomes: {
        succeeded: ruleCodec(
          object({
            loop: { rule: nullable(text) },
            selected: { rule: literal('none', 'named', 'graph'), optional: true, since: 10 },
            revision: { rule: anyText },
          }),
        ),
        'not-found': empty,
      },
      countsAsAccess: true,
      since: 6,
    },
    // What a call the loop made of its own was asked and gave back, by its record in this session's history.
    'read-call-record': {
      identity: 'login',
      effect: 'read',
      limit: 'small',
      body: ruleCodec(object({ ...target, entry: { rule: text } })),
      outcomes: {
        succeeded: ruleCodec(object({ request: { rule: json }, answer: { rule: json } })),
        'not-found': empty,
      },
      countsAsAccess: true,
      since: 11,
    },
    'read-history-entry': {
      ...loginRead,
      body: ruleCodec(readHistoryEntry),
      outcomes: { succeeded: ruleCodec(historyEntryPart), 'not-found': empty, invalid: empty },
      since: 18,
    },
    'read-session-defaults': {
      ...loginRead,
      body: ruleCodec(object({ tenant: { rule: tenant } })),
      outcomes: { succeeded: ruleCodec(object({ definition: { rule: nullable(text) } })) },
      since: 16,
    },
    'read-session-place': {
      ...loginRead,
      body: ruleCodec(object(target)),
      outcomes: {
        succeeded: ruleCodec(
          object({
            conversation: { rule: session },
            earlier: { rule: nullable(session) },
            parent: { rule: nullable(session) },
            title: { rule: nullable(anyText), optional: true, since: 20 },
          }),
        ),
      },
      since: 17,
    },
    'rename-session': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(
        object({ ...target, controlId: { rule: text }, title: { rule: nullable(anyText) } }),
      ),
      outcomes: {
        succeeded: ruleCodec(
          object({ controlId: { rule: text }, title: { rule: nullable(text) } }),
        ),
        invalid: empty,
        'not-found': empty,
        conflict: empty,
      },
      countsAsAccess: true,
      since: 20,
    },
    'pin-session': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(object({ ...target, controlId: { rule: text }, pinned: { rule: boolean } })),
      outcomes: {
        succeeded: ruleCodec(object({ controlId: { rule: text }, pinned: { rule: boolean } })),
        'not-found': empty,
        conflict: empty,
      },
      countsAsAccess: true,
      since: 23,
    },
    'take-back-input': {
      identity: 'login',
      effect: 'commit',
      limit: 'small',
      body: ruleCodec(object({ ...target, input: { rule: text } })),
      outcomes: {
        succeeded: ruleCodec(object({ recovered: { rule: boolean } })),
        archived: empty,
        conflict: empty,
        unknown: true,
      },
      countsAsAccess: true,
      since: 23,
    },
  },
  observations: {
    'observe-sessions': {
      identity: 'login',
      open: ruleCodec(object({ tenant: { rule: tenant } })),
      frame: ruleCodec(object({ kind: { rule: literal('changed') } })),
      ends: [],
      since: 23,
    },
    'observe-session': {
      identity: 'login',
      open: ruleCodec(observeSessionOpen),
      frame: ruleCodec(observeSessionFrame),
      ends: ['refresh-exhausted'],
      countsAsAccess: true,
    },
  },
})

export type SessionProtocol = typeof sessionProtocol
