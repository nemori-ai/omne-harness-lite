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

const count = { kind: 'count' } as const
const yes = { kind: 'boolean' } as const

const read = { identity: 'login', effect: 'read', limit: 'small', countsAsAccess: true } as const
const commit = { ...read, effect: 'commit' } as const
const none = ruleCodec(object({}))
const page = { tenant: { rule: tenant }, tab: { rule: text } } as const
const ofTab = ruleCodec(object(page))
const refused = <const V extends readonly string[]>(...reasons: V) =>
  ruleCodec(object({ reason: { rule: literal(...reasons) } }))

const hold = oneOf(
  object({ holder: { rule: literal('agent') }, locked: { rule: yes } }),
  object({
    holder: { rule: literal('person') },
    locked: { rule: yes },
    operating: { rule: yes },
    why: { rule: literal('card', 'person') },
  }),
)
const tabView = object({
  tab: { rule: text },
  url: { rule: string },
  title: { rule: string },
  session: { rule: session },
  busy: { rule: yes },
  hold: { rule: hold },
})

/** A point of the view, both ways in ten-thousandths of it: the same place at whatever size it is seen. */
const point = object({ x: { rule: count }, y: { rule: count } })
/** A place in the page, in its own pixels. */
const place = object({
  x: { rule: count },
  y: { rule: count },
  width: { rule: count },
  height: { rule: count },
})
const held = { rule: array(literal('Shift', 'Control', 'Alt', 'Meta')), optional: true } as const
const input = oneOf(
  object({ act: { rule: literal('move') }, at: { rule: point }, held }),
  object({
    act: { rule: literal('down', 'up') },
    at: { rule: point },
    button: { rule: literal('left', 'right') },
    clicks: { rule: positive },
    held,
  }),
  object({
    act: { rule: literal('wheel') },
    at: { rule: point },
    up: { rule: count, optional: true },
    down: { rule: count, optional: true },
    left: { rule: count, optional: true },
    right: { rule: count, optional: true },
    held,
  }),
  object({ act: { rule: literal('key') }, key: { rule: text } }),
  object({ act: { rule: literal('text', 'compose', 'paste') }, text: { rule: string } }),
  object({ act: { rule: literal('visit') }, url: { rule: text } }),
  object({ act: { rule: literal('back', 'forward', 'reload', 'stop') } }),
)

const question = oneOf(
  object({
    kind: { rule: literal('alert', 'confirm', 'prompt') },
    message: { rule: string },
    given: { rule: string },
  }),
  object({ kind: { rule: literal('leave') } }),
  object({
    kind: { rule: literal('option') },
    place: { rule: place },
    options: { rule: array(object({ label: { rule: string }, disabled: { rule: yes } })) },
    chosen: { rule: count, optional: true },
  }),
  object({
    kind: { rule: literal('value') },
    place: { rule: place },
    type: { rule: string },
    value: { rule: string },
    min: { rule: string },
    max: { rule: string },
    step: { rule: string },
  }),
  object({
    kind: { rule: literal('menu') },
    place: { rule: place },
    text: { rule: string },
    edits: { rule: yes },
    link: { rule: string, optional: true },
    image: { rule: string, optional: true },
  }),
  object({
    kind: { rule: literal('files') },
    several: { rule: yes },
    directories: { rule: yes },
  }),
  object({
    kind: { rule: literal('download') },
    name: { rule: string },
    bytes: { rule: count },
    url: { rule: string },
  }),
)
/** What the person says to a question; without one, no. `files`: so many were handed; `save`: into the downloads. */
const answer = object({
  text: { rule: string, optional: true },
  option: { rule: count, optional: true },
  value: { rule: string, optional: true },
  files: { rule: positive, optional: true },
  save: { rule: yes, optional: true },
})

const sight = oneOf(
  object({ kind: { rule: literal('held') }, hold: { rule: hold } }),
  object({
    kind: { rule: literal('face') },
    url: { rule: string },
    title: { rule: string },
    loading: { rule: yes },
    back: { rule: yes },
    forward: { rule: yes },
    width: { rule: positive },
    height: { rule: positive },
  }),
  object({ kind: { rule: literal('agent') }, at: { rule: point }, pressed: { rule: yes } }),
  object({ kind: { rule: literal('cursor') }, cursor: { rule: string } }),
  object({ kind: { rule: literal('caret') }, place: { rule: place, optional: true } }),
  object({
    kind: { rule: literal('asked') },
    ask: { rule: positive },
    question: { rule: question },
  }),
  object({ kind: { rule: literal('settled') }, ask: { rule: positive } }),
  object({ kind: { rule: literal('copied') }, text: { rule: string } }),
  object({ kind: { rule: literal('saved') }, name: { rule: string }, whole: { rule: yes } }),
  object({ kind: { rule: literal('failed') }, why: { rule: string } }),
  object({
    kind: { rule: literal('picture') },
    number: { rule: positive },
    codec: { rule: string, optional: true },
    width: { rule: positive },
    height: { rule: positive },
    bytes: { rule: bytes },
  }),
)

/** Whether the agent that was cut off heard of it; `not-needed`: none was at work there, or it was the person's already. */
const told = ruleCodec(object({ agent: { rule: literal('told', 'not-needed', 'not-told') } }))
const turned = { succeeded: told, 'not-found': none } as const
const ofTenant = ruleCodec(object({ tenant: { rule: tenant } }))
const account = {
  tenant: { rule: tenant },
  site: { rule: string },
  name: { rule: string },
} as const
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

/** What the person sees and does of the browser of their tenant, and what it keeps for them. A tab is named by its number
 *  alone, so a call on one is answered where the browser is; every commit comes to the same state when sent again. */
export const browserProtocol = defineProtocol({
  name: 'browser',
  major: 2,
  operations: {
    /** The tabs a session opened and those the sessions it sent out opened; `unplaced`: so many could not be told apart. */
    'list-tabs': {
      ...read,
      body: ruleCodec(object({ tenant: { rule: tenant }, session: { rule: session } })),
      outcomes: {
        succeeded: ruleCodec(object({ tabs: { rule: array(tabView) }, unplaced: { rule: count } })),
      },
    },
    /** One tab, and the session that opened it: where a card that names the tab leads. */
    'read-tab': {
      ...read,
      body: ofTab,
      outcomes: { succeeded: ruleCodec(tabView), 'not-found': none },
    },
    'open-tab': {
      ...commit,
      body: ruleCodec(
        object({
          tenant: { rule: tenant },
          session: { rule: session },
          url: { rule: text, optional: true },
        }),
      ),
      outcomes: {
        succeeded: ruleCodec(object({ tab: { rule: text } })),
        conflict: refused('no-room', 'session-ended'),
        invalid: none,
      },
    },
    'close-tab': { ...commit, body: ofTab, outcomes: turned },
    'take-tab': { ...commit, body: ofTab, outcomes: turned },
    'lock-tab': { ...commit, body: ofTab, outcomes: turned },
    'unlock-tab': { ...commit, body: ofTab, outcomes: { succeeded: none, 'not-found': none } },
    /** Giving a tab back is the answer to the card it was given with, while that card waits. */
    'return-tab': {
      ...commit,
      body: ruleCodec(object({ ...page, did: { rule: literal('done', 'cannot') } })),
      outcomes: { ...turned, conflict: refused('card-waits') },
    },
    /** Input of the person, a batch at a time; one sent again under the same number is not done twice. */
    'use-tab': {
      ...commit,
      limit: 'input',
      carriesCredential: true,
      body: ruleCodec(
        object({
          ...page,
          by: { rule: text },
          number: { rule: positive },
          inputs: { rule: { kind: 'array', item: input, nonempty: true, max: 64 } },
        }),
      ),
      outcomes: {
        succeeded: none,
        'not-found': none,
        conflict: refused('not-operating'),
        invalid: none,
      },
    },
    /** One part of a file the person picked for a question of the page; parts come in order from zero. */
    'hand-file': {
      ...commit,
      limit: 'input',
      carriesCredential: true,
      body: ruleCodec(
        object({
          ...page,
          ask: { rule: positive },
          file: { rule: count },
          name: { rule: text },
          part: { rule: count },
          bytes: { rule: bytes },
        }),
      ),
      outcomes: {
        succeeded: none,
        'not-found': none,
        conflict: refused('not-operating', 'not-in-order', 'too-large'),
      },
    },
    'answer-tab': {
      ...commit,
      limit: 'input',
      carriesCredential: true,
      body: ruleCodec(
        object({
          ...page,
          ask: { rule: positive },
          answer: { rule: answer, optional: true },
        }),
      ),
      outcomes: { succeeded: none, 'not-found': none, conflict: refused('not-operating') },
    },
    'list-remembered': {
      ...read,
      body: ofTenant,
      outcomes: { succeeded: ruleCodec(object({ entries: { rule: array(remembered) } })) },
    },
    'list-sites': {
      ...read,
      body: ofTenant,
      outcomes: { succeeded: ruleCodec(object({ sites: { rule: array(keptSite) } })) },
    },
    'replace-remembered': {
      ...commit,
      carriesCredential: true,
      body: ruleCodec(object({ ...account, value: { rule: text } })),
      outcomes: kept,
    },
    'delete-remembered': { ...commit, body: ruleCodec(object(account)), outcomes: kept },
    'clear-identity': { ...commit, body: ofTenant, outcomes: { succeeded: none } },
  },
  observations: {
    'observe-browser': {
      identity: 'login',
      open: ofTenant,
      frame: ruleCodec(object({ kind: { rule: literal('changed') } })),
      ends: [],
    },
    /** One tab as it is now and from now on: whose hands it is in, its page and its pictures, in the order it happened.
     *  The page takes the size it is watched at; `pixels` is how wide its pictures are at most. */
    'observe-tab': {
      identity: 'login',
      open: ruleCodec(
        object({
          ...page,
          width: { rule: positive },
          height: { rule: positive },
          pixels: { rule: positive },
        }),
      ),
      frame: ruleCodec(sight),
      ends: ['closed'],
    },
  },
})

export type BrowserProtocol = typeof browserProtocol
export type BrowserHoldView = RuleValue<typeof hold>
export type BrowserTabView = RuleValue<typeof tabView>
export type BrowserInput = RuleValue<typeof input>
export type BrowserQuestion = RuleValue<typeof question>
export type BrowserAnswer = RuleValue<typeof answer>
export type BrowserSight = RuleValue<typeof sight>
export type BrowserTold = 'told' | 'not-needed' | 'not-told'
export type BrowserRememberedView = RuleValue<typeof remembered>
/** A site the shared login state is kept for. `used`: somebody was on its page when that state changed; `opened`: a page
 *  of its own was; `other`: neither is known. Whether a login still holds only the site knows. */
export type BrowserSiteView = RuleValue<typeof keptSite>
