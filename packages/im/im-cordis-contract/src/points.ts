import type { Contract } from '@omne-harness/dynamis'

export const IM_PROVIDERS_POINT = 'im.providers'
export const IM_PROVIDER_EXAMPLE = [
  '{"point":"im.providers","key":"notes-chat","module":"chat.js","export":"chat"}',
  'chat.js:',
  'export function chat() {',
  '  return {',
  '    about: {',
  '      hearsUnaddressed: true, topics: false, history: false, startsTalks: true,',
  '      speaksAs: "assistant", maxChars: 2000, carriesId: false,',
  '    },',
  '    form: { title: "Notes chat", steps: [{ says: "Fill in the token on the page of this plugin" }] },',
  '    check: async () => ({ kind: "ready", self: { id: "bot", name: "assistant" } }),',
  '    pull: async ({ cursor }) => ({ heard: [], cursor: cursor ?? "0" }),',
  '    send: async () => ({ kind: "unknown", reason: "not written yet" }),',
  '    people: async () => ({ kind: "read", people: [], groups: [] }),',
  '  }',
  '}',
].join('\n')

const text = Object.freeze({ kind: 'text' } as const)
const flag = Object.freeze({ kind: 'boolean' } as const)
const call = Object.freeze({
  kind: 'function',
  takes: Object.freeze([Object.freeze({ name: 'input', shape: Object.freeze({ kind: 'json' }) })]),
  gives: Object.freeze({ kind: 'json' }),
} as const)

const ABOUT = Object.freeze({
  kind: 'object',
  fields: Object.freeze({
    hearsUnaddressed: Object.freeze({
      shape: flag,
      says: 'whether it hears what does not name the assistant',
    }),
    topics: Object.freeze({ shape: flag, says: 'whether a group has threads' }),
    history: Object.freeze({ shape: flag, says: 'whether what was said can be read back' }),
    startsTalks: Object.freeze({
      shape: flag,
      says: 'whether it can speak to somebody who has not spoken first',
    }),
    buttons: Object.freeze({ shape: flag, says: 'whether a message can carry buttons' }),
    speaksAs: Object.freeze({
      shape: Object.freeze({ kind: 'literal', values: Object.freeze(['assistant', 'person']) }),
      says: 'whether the account is the own one of the assistant or that of the person',
    }),
    maxChars: Object.freeze({
      shape: Object.freeze({ kind: 'integer' }),
      says: 'how long one message may be',
    }),
    carriesId: Object.freeze({
      shape: flag,
      says: 'whether a message can carry an id of ours that comes back when it is read',
    }),
  }),
} as const)

/** The rules of the point where a platform is brought to the register: what one gives, and what becomes of one that fails or goes. */
export const imProvidersContract: Contract = Object.freeze({
  name: IM_PROVIDERS_POINT,
  title: 'IM 收发',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the platform',
  gives:
    'the account it is used with. The code of a tenant gets no keys: they go in server.outbound.credentials and the host puts them in each request',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ about: 'object', send: 'function' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one platform: how it hears, sends, looks for what was sent, and finds people',
      fields: Object.freeze({
        about: Object.freeze({ shape: ABOUT, says: 'what this platform can do; say no truly' }),
        form: Object.freeze({
          shape: Object.freeze({
            kind: 'object',
            fields: Object.freeze({
              title: Object.freeze({ shape: text, says: 'what a person calls the platform' }),
              keys: Object.freeze({
                shape: Object.freeze({ kind: 'json' }),
                says: 'the keys a person fills in: a list of { item, title, hint }',
              }),
              steps: Object.freeze({
                shape: Object.freeze({ kind: 'json' }),
                says: 'how a person comes by them: a list of { says, link }, link null where there is none',
              }),
            }),
          }),
          says: 'what a person fills in for an account',
        }),
        check: Object.freeze({
          shape: call,
          says: 'says who the assistant is there, or which key or permission is missing',
        }),
        connect: Object.freeze({
          shape: call,
          optional: true,
          says: 'stays linked and hands over each word; call one taken only after input.taken resolved. Only a platform of the deployment has it, in place of pull',
        }),
        pull: Object.freeze({
          shape: call,
          optional: true,
          says: 'gives what was said since input.cursor, oldest first, and the next cursor; asked every ten seconds at most. What a tenant brings has this and no connect',
        }),
        send: Object.freeze({
          shape: call,
          says: 'sends one message once: sent, refused, too-soon with afterMs, or unknown; never tries again by itself',
        }),
        find: Object.freeze({
          shape: call,
          optional: true,
          says: 'looks for a message that may have gone: found, not-there, or cannot',
        }),
        history: Object.freeze({
          shape: call,
          optional: true,
          says: 'reads back what was said; left out where about.history is false',
        }),
        people: Object.freeze({
          shape: call,
          says: 'finds people and groups by a name, lists who is in a group, or says whom an id means',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, press 接上 on the IM page to make an account of it, fill in its keys, and see the account say 连着.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a platform with two providers has none; a send that throws or passes the time limit is not known and is looked for, never sent again; anything else that fails did not happen this time and is tried again later, and the person hears when nothing could be heard for a while',
  version: 1,
  revision: 2,
  keys: 'public',
  conformance: null,
  summary:
    'The platforms the assistant of a person can talk on. Read in the scope of the tenant whose account it is; one of the deployment is locked, and only one of the deployment links, shows cards or is taken for the person. Withdrawn, it hears nothing more, what it was sending gets its ending, and it closes; the exchanges stay.',
  example: IM_PROVIDER_EXAMPLE,
})
