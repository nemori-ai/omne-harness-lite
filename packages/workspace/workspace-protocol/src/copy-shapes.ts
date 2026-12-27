import type { RuleValue } from '@omne-harness/public-contract'
import {
  array,
  boolean,
  count,
  kind,
  literal,
  nullable,
  object,
  oneOf,
  string,
  text,
} from './rules.ts'

export const filesNamed = object({ count: { rule: count }, first: { rule: array(string) } })

const whose = oneOf(
  object({ kind: kind('named'), landing: { rule: text }, name: { rule: string } }),
  object({ kind: kind('another-participant') }),
)
/** The landings something came by. None: a person or a program wrote it. */
const byWhom = { rule: array(whose) } as const

const howClashing = literal('same-lines', 'gone-and-changed', 'whole-file', 'file-and-directory')
const inCopy = literal('own', 'theirs', 'both')
/** `lines`: where each place begins, counted from one, in the source; none where it cannot be told by lines. */
const clash = object({
  path: { rule: string },
  how: { rule: howClashing },
  lines: { rule: array(count) },
  with: byWhom,
  inCopy: { rule: inCopy },
})

const rework = oneOf(
  object({
    kind: kind('clashing'),
    count: { rule: count },
    clashes: { rule: array(clash) },
  }),
  object({ kind: kind('markers-left', 'still-changing'), files: { rule: filesNamed } }),
  object({ kind: kind('brought-in'), files: { rule: filesNamed }, by: byWhom }),
  object({
    kind: kind('check-failed'),
    command: { rule: string },
    brief: { rule: nullable(string) },
    said: { rule: nullable(string) },
  }),
  object({ kind: kind('unchecked'), command: { rule: string }, reason: { rule: string } }),
  object({ kind: kind('settings-unreadable'), file: { rule: string }, reason: { rule: string } }),
)

const notWritten = object({
  path: { rule: string },
  why: {
    rule: literal(
      'link',
      'in-the-way',
      'too-large',
      'read-only',
      'shared',
      'file-system',
      'not-allowed',
      'changing',
    ),
  },
})
const stop = oneOf(
  object({
    kind: kind(
      'source-gone',
      'source-away',
      'copy-gone',
      'copy-away',
      'unsupported',
      'round-failed',
    ),
    reason: { rule: string },
  }),
  object({
    kind: kind('not-permitted', 'source-keeps-changing', 'out-of-time', 'round-cancelled'),
  }),
  object({
    kind: kind('other-branch'),
    now: { rule: nullable(string) },
    was: { rule: nullable(string) },
  }),
  object({ kind: kind('under-way'), what: { rule: string } }),
  object({
    kind: kind('cannot-write', 'copy-cannot-take'),
    count: { rule: count },
    files: { rule: array(notWritten) },
  }),
  object({ kind: kind('no-room'), missingBytes: { rule: nullable(count) } }),
  object({ kind: kind('given-up'), rework: { rule: rework } }),
)

const landed = { rule: nullable(object({ landing: { rule: text }, isOut: { rule: boolean } })) }
const closed = oneOf(
  object({ why: kind('all-landed') }),
  object({ why: kind('discarded'), repositoriesNotKept: { rule: nullable(filesNamed) } }),
  object({ why: kind('not-built'), reason: { rule: string } }),
)

/** Where a line of work is now. `notYet`: its agent said why it does not land this round. `done`: its round is over and nothing keeps it; without `landed` it changed nothing. `isPartly`: some of it is in the source already. */
const stage = oneOf(
  object({ kind: kind('building', 'taking-in', 'writing') }),
  object({ kind: kind('working'), notYet: { rule: nullable(string) } }),
  object({ kind: kind('waiting'), ahead: { rule: count } }),
  object({ kind: kind('checking'), command: { rule: string }, sinceMs: { rule: count } }),
  object({
    kind: kind('rework'),
    why: { rule: rework },
    timesSentBack: { rule: count },
    isPartly: { rule: boolean },
  }),
  object({ kind: kind('stopped'), why: { rule: stop }, isPartly: { rule: boolean } }),
  object({ kind: kind('done'), landed }),
  object({ kind: kind('closed'), as: { rule: closed }, landed, keptUntilMs: { rule: count } }),
)

const mark = oneOf(
  object({
    kind: kind('took'),
    atMs: { rule: count },
    files: { rule: filesNamed },
    by: byWhom,
    notTaken: { rule: array(clash) },
  }),
  object({
    kind: kind('sent-back'),
    atMs: { rule: count },
    why: {
      rule: literal(
        'clashing',
        'markers-left',
        'still-changing',
        'brought-in',
        'check-failed',
        'unchecked',
        'settings-unreadable',
      ),
    },
  }),
  object({ kind: kind('landed'), atMs: { rule: count }, landing: { rule: text } }),
)

const ofCopy = {
  copy: { rule: text },
  source: { rule: text },
  startedAtMs: { rule: count },
  changedAtMs: { rule: count },
} as const
/** `session`: the one its line of work goes on in now; null while that cannot be told. `callId`: the call it was dispatched by, by the name the history of `dispatchedBy` has for it; null where none is known. `mayDiscard`: whoever asks may discard it, and bring it back. */
export const copy = oneOf(
  object({
    kind: kind('own'),
    ...ofCopy,
    name: { rule: string },
    directory: { rule: string },
    stage: { rule: stage },
    session: {
      rule: nullable(
        object({
          session: { rule: text },
          dispatchedBy: { rule: nullable(text) },
          callId: { rule: nullable(text) },
          isArchived: { rule: boolean },
        }),
      ),
    },
    marks: { rule: array(mark) },
  }),
  object({
    kind: kind('another-participant'),
    ...ofCopy,
    stage: {
      rule: literal(
        'building',
        'working',
        'waiting',
        'taking-in',
        'checking',
        'writing',
        'rework',
        'stopped',
        'done',
        'closed',
      ),
    },
    keptUntilMs: { rule: nullable(count) },
    mayDiscard: { rule: boolean },
  }),
)

const piece = object({
  line: { rule: count },
  lines: { rule: array(string) },
  more: { rule: count },
})
const place = object({
  path: { rule: string },
  how: { rule: howClashing },
  with: byWhom,
  inCopy: { rule: inCopy },
  sides: { rule: nullable(object({ own: { rule: piece }, theirs: { rule: piece } })) },
})
const howChanged = oneOf(
  object({ how: kind('added', 'changed', 'removed'), path: { rule: string } }),
  object({ how: kind('renamed'), from: { rule: string }, path: { rule: string } }),
)
const changed = {
  count: { rule: count },
  files: { rule: array(howChanged) },
} as const
export const copyLooked = object({
  copy: { rule: copy },
  left: {
    rule: oneOf(
      object({ kind: kind('read'), ...changed }),
      object({ kind: kind('unread'), reason: { rule: string } }),
    ),
  },
  repositories: { rule: filesNamed },
  places: { rule: array(place) },
})

const toward = { rule: literal('out', 'in') } as const
/** `untilMs`: it can be undone, or done again, until then; null: no more. `couldNot`: it was last asked to go the other way, and nothing of it did. `notThere`: files it had made that were not in their place any more, and may be there by another name. `waitsFor`: who is written first. `entangled`: what came later hangs together with it, and `moved` were through before that was met, or may be, where that `isUnseen`. */
const couldNot = {
  rule: object({ toward, atMs: { rule: count }, why: { rule: stop } }),
  optional: true,
} as const
const landingStanding = oneOf(
  object({ kind: kind('in'), untilMs: { rule: nullable(count) }, couldNot }),
  object({
    kind: kind('out'),
    atMs: { rule: count },
    untilMs: { rule: nullable(count) },
    couldNot,
    notThere: { rule: filesNamed, optional: true },
  }),
  object({ kind: kind('going'), toward, waitsFor: { rule: nullable(whose) } }),
  object({
    kind: kind('entangled'),
    toward,
    with: byWhom,
    places: { rule: array(object({ path: { rule: string }, lines: { rule: array(count) } })) },
    moved: { rule: filesNamed },
    isUnseen: { rule: boolean, optional: true },
    sorting: {
      rule: oneOf(
        object({ kind: kind('asked'), session: { rule: text } }),
        object({ kind: kind('nobody') }),
        object({
          kind: kind('sorted'),
          session: { rule: text },
          atMs: { rule: count },
          landing: { rule: nullable(text) },
        }),
        object({ kind: kind('not-sorted'), session: { rule: text }, reason: { rule: string } }),
      ),
    },
  }),
)

const checked = oneOf(
  object({ kind: kind('passed'), command: { rule: string } }),
  object({ kind: kind('no-check') }),
  object({ kind: kind('unchecked'), reason: { rule: string } }),
)
const ofLanding = {
  landing: { rule: text },
  source: { rule: text },
  atMs: { rule: count },
  files: { rule: filesNamed },
  isPartly: { rule: boolean },
  standing: { rule: landingStanding },
} as const
/** `aside`: what others wrote in the instant it was written; `overwritten` reads it. `commits`: made in the copy, on no branch. */
export const landing = oneOf(
  object({
    kind: kind('own'),
    ...ofLanding,
    copy: { rule: text },
    name: { rule: string },
    about: { rule: string },
    checked: { rule: checked },
    commits: { rule: count },
    aside: { rule: array(object({ path: { rule: string }, overwritten: { rule: text } })) },
  }),
  object({
    kind: kind('another-participant'),
    ...ofLanding,
    checked: { rule: literal('passed', 'no-check', 'unchecked') },
    mayUndo: { rule: boolean },
  }),
)
export const landingRead = object({
  landing: { rule: landing },
  ...changed,
  settled: {
    rule: array(object({ path: { rule: string }, with: byWhom, now: { rule: piece } })),
  },
})

export type WorkspaceCopyBody = RuleValue<typeof copy>
export type WorkspaceOwnCopyBody = Extract<WorkspaceCopyBody, { kind: 'own' }>
export type WorkspaceCopyStageBody = RuleValue<typeof stage>
export type WorkspaceCopyMarkBody = RuleValue<typeof mark>
export type WorkspaceCopyReworkBody = RuleValue<typeof rework>
export type WorkspaceCopyStopBody = RuleValue<typeof stop>
export type WorkspaceCopyClashBody = RuleValue<typeof clash>
export type WorkspaceCopyPlaceBody = RuleValue<typeof place>
export type WorkspaceCopyLookedBody = RuleValue<typeof copyLooked>
export type WorkspaceLandingBody = RuleValue<typeof landing>
export type WorkspaceOwnLandingBody = Extract<WorkspaceLandingBody, { kind: 'own' }>
export type WorkspaceLandingStandingBody = RuleValue<typeof landingStanding>
export type WorkspaceLandingReadBody = RuleValue<typeof landingRead>
export type WorkspaceFilesNamedBody = RuleValue<typeof filesNamed>
export type WorkspaceWhoseBody = RuleValue<typeof whose>
