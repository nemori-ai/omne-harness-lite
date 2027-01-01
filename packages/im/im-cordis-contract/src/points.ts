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
          says: 'answers { kind: "ready", self: { id, name } }, who the assistant is there, or { kind: "fault", faults: [{ kind: "key-missing" | "key-refused" | "permission-missing" | "unreachable", what }] }',
        }),
        connect: Object.freeze({
          shape: call,
          optional: true,
          says: 'stays linked and hands over each word; call one taken only after input.taken resolved. Only a platform of the deployment has it, in place of pull',
        }),
        pull: Object.freeze({
          shape: call,
          optional: true,
          says: 'only of a plugin of a tenant, in place of connect; asked every ten seconds or so. pull({ cursor }) answers { heard, cursor }: what was said since that cursor, oldest first, and the next cursor, always a string, the same one where nothing was said. cursor null is the first time: give nothing and the cursor of now. It throws when it cannot tell, and is asked again from the same cursor. One of heard is { id, kind?: "said" | "edited" | "withdrawn", of?, place: { id, name, kind: "group" | "private" }, topic?, quotes?, from: { id, name, kind: "colleague" | "bot" | "outsider" | "unknown" }, addressed: "yes" | "no" | "unsaid", text, files?, at: ISO-8601 with its zone }. For said, id is of the message itself, the one its chat names it by in a thread, never the number of the event: the answer goes into the thread of that id, and told twice it is known by it. No other message of the whole chat has it: where each group counts for itself, put the group in front. For edited and withdrawn, id is of that event, and of is the message. Somebody who cannot be told to be of the company is unknown. One that cannot be read is left out, and stands among the last failures of the plugin',
        }),
        send: Object.freeze({
          shape: call,
          says: 'send({ id, to: { place, person, topic }, text }) sends once and never tries again: { kind: "sent", id, place, topic }, topic being the thread it stands in, or its own id where it is the first of one; { kind: "refused", reason, gone? }; { kind: "too-soon", afterMs }; or { kind: "unknown", reason }. place null means the private talk with person. Whatever leaves it open whether the message arrived, such as a broken connection or a time that ran out, is unknown and never refused',
        }),
        find: Object.freeze({
          shape: call,
          optional: true,
          says: 'find({ id, to, text, since, byText }) looks for a message that may have gone: by id where about.carriesId, by its text where byText: { kind: "found", id, place, topic }, { kind: "not-there" } or { kind: "cannot" }. It throws when it cannot tell now',
        }),
        history: Object.freeze({
          shape: call,
          optional: true,
          says: 'history({ place, topic, before, limit }) is there exactly where about.history is true: { kind: "read", messages: [{ id, from, text, at }], more }, oldest first; more is what to give as before for what stands earlier, or null',
        }),
        people: Object.freeze({
          shape: call,
          says: 'people({ find }) with find { name }, { group } or { id } answers { kind: "read", people: [{ id, name, title, outside }], groups: [{ id, name, outside }] }; an id that means nobody gives none',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, press 接上 on the IM page to make an account of it, fill in its keys, and see the account say 可用.',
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
