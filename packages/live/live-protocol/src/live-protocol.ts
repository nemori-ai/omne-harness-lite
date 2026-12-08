import { defineProtocol, ruleCodec, type RuleValue } from '@omne-harness/public-contract'

const text = { kind: 'text' } as const
const tenant = { kind: 'tenant' } as const
const sessionId = { kind: 'session' } as const

const object = <const F extends Record<string, { readonly rule: unknown }>>(fields: F) =>
  ({ kind: 'object', fields }) as const
const literal = <const V extends readonly string[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
const is = <const K extends string>(value: K) => ({ rule: literal(value) })

const cause = {
  kind: 'one-of',
  rules: [
    object({ by: is('upstream'), cause: { rule: literal('refused', 'unreachable', 'unknown') } }),
    object({
      by: is('session'),
      reason: { rule: literal('agent-unsupported', 'no-model', 'session-unusable', 'denied') },
    }),
  ],
} as const
const reason = {
  kind: 'one-of',
  rules: [
    object({ kind: { rule: literal('left', 'expired', 'runtime-lost') } }),
    object({ kind: is('not-opened'), cause: { rule: cause } }),
    object({ kind: is('call-closed'), outcome: { rule: text } }),
    object({ kind: is('superseded'), by: { rule: text } }),
  ],
} as const
/** A leg as the device sees it: its number and its state; an ended one says why. */
const view = {
  kind: 'one-of',
  rules: [
    object({ leg: { rule: text }, state: { rule: literal('ready', 'taken', 'connected') } }),
    object({ leg: { rule: text }, state: is('ended'), reason: { rule: reason } }),
  ],
} as const
const ofSession = { tenant: { rule: tenant }, session: { rule: sessionId } } as const
const ofLeg = { ...ofSession, leg: { rule: text } } as const
/** An input source of the session's calls: on says whether it runs, or would run, in the call now; a name with two sources is a conflict. */
const source = {
  kind: 'one-of',
  rules: [
    object({
      source: { rule: text },
      label: { rule: text },
      default: { rule: { kind: 'boolean' } },
      on: { rule: { kind: 'boolean' } },
    }),
    object({ source: { rule: text }, conflict: { rule: { kind: 'literal', values: [true] } } }),
  ],
} as const
const legView = ruleCodec(view)
const notFound = ruleCodec(object({}))

const read = { identity: 'login', effect: 'read', limit: 'small', countsAsAccess: true } as const
const commit = { ...read, effect: 'commit' } as const

/** The device side of a call: an offer, the same request asked after, leaving, and the changes of one leg.
 * There is no command to a call and no sound here: sound goes between the device and the upstream. */
export const liveProtocol = defineProtocol({
  name: 'live',
  major: 1,
  operations: {
    /** After `unknown`, `recognize` with the same request says what became of it. */
    offer: {
      ...commit,
      limit: 'input',
      body: ruleCodec(
        object({
          ...ofSession,
          request: { rule: text },
          offer: { rule: text },
          sources: { rule: { kind: 'array', item: text }, optional: true, since: 2 },
        }),
      ),
      outcomes: {
        succeeded: legView,
        conflict: ruleCodec(
          object({ reason: { rule: literal('already-in-call', 'connecting', 'in-call') } }),
        ),
      },
    },
    recognize: {
      ...read,
      body: ruleCodec(object({ ...ofSession, request: { rule: text } })),
      outcomes: { succeeded: legView, 'not-found': notFound },
    },
    leave: {
      ...commit,
      body: ruleCodec(object(ofLeg)),
      outcomes: { succeeded: legView, 'not-found': notFound },
    },
    sources: {
      ...read,
      since: 2,
      body: ruleCodec(object(ofSession)),
      outcomes: {
        succeeded: ruleCodec(object({ sources: { rule: { kind: 'array', item: source } } })),
      },
    },
    /** Turns one input source on or off for the call of this leg; the change holds from the next read of the source. */
    switch: {
      ...commit,
      since: 2,
      body: ruleCodec(
        object({ ...ofLeg, source: { rule: text }, on: { rule: { kind: 'boolean' } } }),
      ),
      outcomes: { succeeded: ruleCodec(source), 'not-found': notFound },
    },
  },
  observations: {
    /** The leg now, then each change; the answer only to the login that gave the offer (LV-8). It ends after the frame
     * of an ended leg. A leg that is not here now (not known, or the server started again) is refused as invalid. */
    leg: {
      identity: 'login',
      open: ruleCodec(object(ofLeg)),
      frame: ruleCodec({
        kind: 'one-of',
        rules: [
          object({ kind: is('changed'), view: { rule: view } }),
          object({ kind: is('answer'), answer: { rule: text } }),
        ],
      }),
      ends: ['ended'],
    },
  },
})

export type LiveProtocol = typeof liveProtocol
export type LegViewBody = RuleValue<typeof view>
export type LegEndBody = RuleValue<typeof reason>
export type IntakeSourceBody = RuleValue<typeof source>
