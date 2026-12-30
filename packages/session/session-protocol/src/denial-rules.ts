import { ruleCodec } from '@omne-harness/public-contract'
import { anyText, object, target, text } from './rules.ts'

const gate = { capabilityId: { rule: text }, enforcementKey: { rule: text } }
/** A gate a person prohibited for this session alone, or one target at it. */
const denial = object({
  ...gate,
  title: { rule: anyText },
  target: { rule: text, optional: true },
})
const empty = ruleCodec(object({}))
const since = 39

export const sessionDenialOperations = {
  'list-session-denials': {
    identity: 'login',
    effect: 'read',
    limit: 'small',
    countsAsAccess: true,
    body: ruleCodec(object(target)),
    outcomes: {
      succeeded: ruleCodec(object({ denials: { rule: { kind: 'array', item: denial } } })),
      'not-found': empty,
    },
    since,
  },
  /** Takes one of them back: the gate is judged for this session as for any other again. */
  'lift-session-denial': {
    identity: 'login',
    effect: 'commit',
    limit: 'small',
    countsAsAccess: true,
    body: ruleCodec(
      object({
        ...target,
        controlId: { rule: text },
        ...gate,
        target: { rule: text, optional: true },
      }),
    ),
    outcomes: {
      succeeded: ruleCodec(object({ controlId: { rule: text } })),
      invalid: empty,
      'not-found': empty,
      conflict: empty,
    },
    since,
  },
} as const
