import { defineProtocol, ruleCodec, type Rule, type RuleValue } from '@omne-harness/public-contract'

type Fields = Readonly<Record<string, { readonly rule: Rule; readonly optional?: true }>>

const text = { kind: 'text' } as const
const string = { kind: 'string' } as const
const tenant = { kind: 'tenant' } as const
const session = { kind: 'session' } as const
const instant = { kind: 'instant' } as const
const positive = { kind: 'positive-integer' } as const
const bytes = { kind: 'bytes' } as const

const object = <const F extends Fields>(fields: F) => ({ kind: 'object', fields }) as const
const literal = <const V extends readonly string[]>(...values: V) =>
  ({ kind: 'literal', values }) as const
const array = <const R extends Rule>(item: R) => ({ kind: 'array', item }) as const
const oneOf = <const R extends readonly Rule[]>(...rules: R) => ({ kind: 'one-of', rules }) as const

const read = { identity: 'login', effect: 'read', limit: 'small', countsAsAccess: true } as const
const commit = { ...read, effect: 'commit' } as const
const none = ruleCodec(object({}))
const ofTab = ruleCodec(object({ tenant: { rule: tenant }, tab: { rule: text } }))

const page = { tab: { rule: text }, url: { rule: string }, title: { rule: string } } as const
const tabView = oneOf(
  object({ ...page, holder: { rule: literal('agent') } }),
  object({
    ...page,
    holder: { rule: literal('person') },
    window: { rule: literal('hidden', 'shown') },
    why: { rule: literal('card', 'person') },
  }),
)
const picture = object({
  bytes: { rule: bytes },
  width: { rule: positive },
  height: { rule: positive },
  takenAt: { rule: instant },
})
const refused = <const V extends readonly string[]>(...reasons: V) =>
  ruleCodec(object({ reason: { rule: literal(...reasons) } }))
const ofTenant = ruleCodec(object({ tenant: { rule: tenant } }))
const place = { tenant: { rule: tenant }, site: { rule: string }, name: { rule: string } } as const
const remembered = object({
  site: { rule: string },
  name: { rule: string },
  rememberedAt: { rule: instant, optional: true },
})
const keptSite = object({
  site: { rule: string },
  how: { rule: literal('used', 'opened', 'other') },
  usedAt: { rule: instant, optional: true },
})
const kept = { succeeded: none, 'not-found': none, 'not-committed': none, invalid: none } as const

/** What the person does to the tabs of the browser of their tenant and to what it keeps for them. A tab is named by its
 *  number alone, so a call on one is answered where the browser is; every commit comes to the same state when sent again. */
export const browserProtocol = defineProtocol({
  name: 'browser',
  major: 1,
  operations: {
    'list-tabs': {
      ...read,
      body: ruleCodec(object({ tenant: { rule: tenant }, session: { rule: session } })),
      outcomes: { succeeded: ruleCodec(object({ tabs: { rule: array(tabView) } })) },
    },
    'show-tab': {
      ...commit,
      body: ofTab,
      outcomes: { succeeded: none, 'not-found': none, conflict: refused('not-present', 'failed') },
    },
    'hide-tab': { ...commit, body: ofTab, outcomes: { succeeded: none, 'not-found': none } },
    'return-tab': {
      ...commit,
      body: ofTab,
      outcomes: { succeeded: none, 'not-found': none, conflict: refused('card-waits') },
    },
    'read-tab-picture': {
      ...read,
      body: ofTab,
      outcomes: {
        succeeded: ruleCodec(object({ tab: { rule: tabView }, picture: { rule: picture } })),
        'not-found': none,
      },
    },
    'list-remembered': {
      ...read,
      body: ofTenant,
      outcomes: { succeeded: ruleCodec(object({ entries: { rule: array(remembered) } })) },
    },
    'list-sites': {
      ...read,
      since: 2,
      body: ofTenant,
      outcomes: { succeeded: ruleCodec(object({ sites: { rule: array(keptSite) } })) },
    },
    'replace-remembered': {
      ...commit,
      body: ruleCodec(object({ ...place, value: { rule: text } })),
      outcomes: kept,
    },
    'delete-remembered': { ...commit, body: ruleCodec(object(place)), outcomes: kept },
    'clear-identity': { ...commit, body: ofTenant, outcomes: { succeeded: none } },
  },
  observations: {
    'observe-browser': {
      identity: 'login',
      open: ruleCodec(object({ tenant: { rule: tenant } })),
      frame: ruleCodec(object({ kind: { rule: literal('changed') } })),
      ends: [],
    },
  },
})

export type BrowserProtocol = typeof browserProtocol
export type BrowserTabView = RuleValue<typeof tabView>
export type BrowserPicture = RuleValue<typeof picture>
export type BrowserRememberedView = RuleValue<typeof remembered>
/** A site the shared login state is kept for. `used`: somebody was on its page when that state changed; `opened`: a page
 *  of its own was; `other`: neither is known. Whether a login still holds only the site knows. */
export type BrowserSiteView = RuleValue<typeof keptSite>
