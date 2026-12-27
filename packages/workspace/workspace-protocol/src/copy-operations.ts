import { ruleCodec } from '@omne-harness/public-contract'
import { copy, copyLooked, filesNamed, landing, landingRead } from './copy-shapes.ts'
import {
  array,
  commit,
  count,
  kind,
  literal,
  none,
  nullable,
  object,
  ofTenant,
  oneOf,
  read,
  refused,
  string,
  text,
  type Fields,
} from './rules.ts'

const since = 5
const ofWorkspace = { ...ofTenant, workspace: { rule: text } } as const
const ofCopy = { ...ofWorkspace, copy: { rule: text } } as const
const ofLanding = { ...ofWorkspace, landing: { rule: text } } as const
const paged = { limit: { rule: count, optional: true } } as const
const bytes = { kind: 'bytes' } as const

const reads = <const F extends Fields>(asked: F) => ({
  ...read,
  since,
  body: ruleCodec(object(asked)),
})
const commits = <const F extends Fields>(asked: F) => ({
  ...commit,
  since,
  body: ruleCodec(object({ ...asked, operation: { rule: text } })),
})
const recalls = <const F extends Fields>(asked: F) => ({
  ...read,
  since,
  body: ruleCodec(object({ ...asked, operation: { rule: text } })),
})
const refusedAs = <const V extends readonly string[]>(...reasons: V) =>
  ruleCodec(object({ reason: { rule: literal('invalid-request', ...reasons) } }))

const done = { succeeded: none, 'not-committed': none } as const
const movesLanding = {
  commit: {
    ...commits(ofLanding),
    outcomes: {
      succeeded: none,
      'no-change': none,
      invalid: refusedAs('kept-no-more', 'going', 'entangled'),
      conflict: none,
    },
  },
  recall: { ...recalls(ofLanding), outcomes: done },
} as const

const discarded = ruleCodec(
  object({ inSource: { rule: nullable(filesNamed) }, keptUntilMs: { rule: count } }),
)
const toSession = { session: { rule: text } } as const

/** Copies of a workspace, and what landed in each source of one. Every commit asked again with the same body answers the same; its `query-` tells after `unknown` whether it was done. */
export const copyOperations = {
  /** Those that are not closed come first, each group with the latest change first. */
  'list-copies': {
    ...reads({
      ...ofWorkspace,
      source: { rule: text, optional: true },
      after: { rule: text, optional: true },
      ...paged,
    }),
    outcomes: {
      succeeded: ruleCodec(
        object({
          copies: { rule: array(copy) },
          next: { rule: nullable(text) },
          support: {
            rule: oneOf(
              object({ kind: kind('supported') }),
              object({ kind: kind('unsupported'), reason: { rule: string } }),
            ),
          },
        }),
      ),
      invalid: refused,
    },
  },
  'look-at-copy': {
    ...reads(ofCopy),
    outcomes: { succeeded: ruleCodec(copyLooked), invalid: refused },
  },
  'discard-copy': {
    ...commits(ofCopy),
    outcomes: {
      succeeded: discarded,
      'no-change': discarded,
      invalid: refusedAs('being-written', 'partly-in-source'),
      conflict: none,
    },
  },
  'query-discard-copy': {
    ...recalls(ofCopy),
    outcomes: { succeeded: discarded, 'not-committed': none },
  },
  'bring-back-copy': {
    ...commits(ofCopy),
    outcomes: {
      succeeded: none,
      'no-change': none,
      invalid: refusedAs('expired', 'not-built', 'source-gone'),
      limited: ruleCodec(
        oneOf(
          object({ what: kind('disk'), missingBytes: { rule: count } }),
          object({ what: kind('copies'), most: { rule: count } }),
        ),
      ),
      conflict: none,
    },
  },
  'query-bring-back-copy': { ...recalls(ofCopy), outcomes: done },
  /** The copy is of the line of work of that session from here on: a session that already works in it. */
  'continue-copy': {
    ...commits({ ...ofCopy, ...toSession }),
    outcomes: {
      succeeded: none,
      'no-change': none,
      invalid: refusedAs(
        'closed',
        'not-built',
        'landing',
        'round-running',
        'no-session',
        'not-in-copy',
      ),
      conflict: none,
    },
  },
  'query-continue-copy': { ...recalls({ ...ofCopy, ...toSession }), outcomes: done },

  /** The latest first. What took one out or in again is no row of its own: it is how that one stands. */
  'list-landings': {
    ...reads({
      ...ofWorkspace,
      source: { rule: text },
      after: { rule: count, optional: true },
      ...paged,
    }),
    outcomes: {
      succeeded: ruleCodec(
        object({ landings: { rule: array(landing) }, next: { rule: nullable(count) } }),
      ),
      invalid: refused,
    },
  },
  'read-landing': { ...reads(ofLanding), outcomes: { succeeded: ruleCodec(landingRead) } },
  /** `before` has what others wrote while it landed: the two sides differ in what this landing brought, and in nothing else. */
  'read-landed-file': {
    ...reads({
      ...ofLanding,
      path: { rule: text },
      side: { rule: literal('before', 'after') },
      from: { rule: count, optional: true },
      ...paged,
    }),
    outcomes: {
      succeeded: ruleCodec(
        oneOf(
          object({
            kind: kind('file'),
            version: { rule: text },
            bytes: { rule: count },
            from: { rule: count },
            part: { rule: bytes },
          }),
          object({ kind: kind('link'), to: { rule: string } }),
          object({ kind: kind('absent') }),
        ),
      ),
      'not-found': ruleCodec(object({ what: { rule: literal('path', 'contents') } })),
      invalid: refused,
    },
  },
  'undo-landing': movesLanding.commit,
  'query-undo-landing': movesLanding.recall,
  'redo-landing': movesLanding.commit,
  'query-redo-landing': movesLanding.recall,
  'sort-out-landing': {
    ...commits({ ...ofLanding, ...toSession }),
    outcomes: {
      succeeded: none,
      'no-change': none,
      invalid: refusedAs('not-entangled', 'no-session'),
      conflict: none,
    },
  },
  'query-sort-out-landing': {
    ...recalls({ ...ofLanding, ...toSession }),
    outcomes: done,
  },
} as const

export const copyObservations = {
  /** A frame says that a copy or a landing of the workspace may have changed, and of which source when that is known. The observer reads again. */
  'observe-copies': {
    identity: 'login',
    since,
    open: ruleCodec(object(ofWorkspace)),
    frame: ruleCodec(object({ kind: kind('changed'), source: { rule: text, optional: true } })),
    ends: [],
  },
} as const
