import { ruleCodec } from '@omne-harness/public-contract'
import { anyText, boolean, json, literal, nullable, object, target, text } from './rules.ts'

const settingName = object({
  providerId: { rule: text },
  definitionId: { rule: text },
  item: { rule: text },
})
const presence = {
  kind: 'one-of',
  rules: [
    object({ kind: { rule: literal('unset') } }),
    object({ kind: { rule: literal('set') }, value: { rule: json } }),
  ],
} as const
/** A setting a session can have of its own: `own` is what was set for it, `outer` what holds without that. */
const sessionSetting = object({
  setting: { rule: settingName },
  title: { rule: anyText },
  purpose: { rule: anyText },
  appliesAt: { rule: anyText },
  consequence: { rule: nullable(anyText) },
  valueSchema: { rule: json },
  own: { rule: presence },
  outer: { rule: presence },
  effective: {
    rule: object({
      value: { rule: presence },
      source: { rule: nullable(literal('default', 'tenant', 'session')) },
    }),
  },
  locked: { rule: boolean },
  /** What the person is told of it where the session begins. */
  opening: { rule: anyText, optional: true, since: 36 },
})
const empty = ruleCodec(object({}))
const since = 33

export const sessionSettingOperations = {
  'list-session-settings': {
    identity: 'login',
    effect: 'read',
    limit: 'small',
    countsAsAccess: true,
    body: ruleCodec(object(target)),
    outcomes: {
      succeeded: ruleCodec(object({ settings: { rule: { kind: 'array', item: sessionSetting } } })),
      'not-found': empty,
    },
    since,
  },
  /** Sets one of them for this session alone, or with `unset` lets the tenant's value hold again. */
  'set-session-setting': {
    identity: 'login',
    effect: 'commit',
    limit: 'small',
    countsAsAccess: true,
    body: ruleCodec(
      object({
        ...target,
        controlId: { rule: text },
        setting: { rule: settingName },
        value: { rule: presence },
      }),
    ),
    outcomes: {
      succeeded: ruleCodec(object({ controlId: { rule: text } })),
      invalid: empty,
      'not-found': empty,
      'not-writable': ruleCodec(object({ reason: { rule: literal('locked') } })),
      conflict: empty,
    },
    since,
  },
} as const
