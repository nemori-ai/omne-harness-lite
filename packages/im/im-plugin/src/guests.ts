import { readFileSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import { canonicalDigest } from '@omne-harness/canonical-json'
import { declare, deployment } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  guestProvider,
  IM_PROVIDER_EXAMPLE,
  IM_PROVIDERS_POINT,
  imProvidersContract,
} from '@omne-harness/im-cordis-contract'
import {
  EXEMPLARS_POINT,
  GUEST_FORMS_POINT,
  type ExemplarItem,
  type GuestFormItem,
} from '@omne-harness/plugin-host-local'
import type { OfficialItem } from '@omne-harness/plugin-official/cordis'
import { callerBound } from '@omne-harness/plugin-protocol'

const CALLER = Object.freeze({ argument: 0, field: 'principal' })
const GIVES = [
  '{ about, form: { title, steps? }, check, pull, send, people, find?, history? }; each function takes one input, with ports on it, and reaches the chat only through ports.outbound.',
  'Every input has account and options, and no key: a key is a credential of server.outbound, named in the request.',
  'check() answers { kind: "ready", self: { id, name } }, who the assistant is there, or { kind: "fault", faults: [{ kind: "key-missing" | "key-refused" | "permission-missing" | "unreachable", what }] }.',
  'pull({ cursor }) answers { heard, cursor }: what was said since that cursor, oldest first, at most 200, and the next cursor, always a string, the same one where nothing was said. cursor null is the first time: give nothing and the cursor of now. It throws when it cannot tell, and is asked again from the same cursor.',
  'One of heard is { id, kind?: "said" | "edited" | "withdrawn", of?, place: { id, name, kind: "group" | "private" }, topic?, quotes?, from: { id, name, kind: "colleague" | "bot" | "outsider" | "unknown" }, addressed: "yes" | "no" | "unsaid", text, files?, at: ISO-8601 }. For said, id is of the message itself, the one its chat names it by in a thread, never the number of the event: the answer goes into the thread of that id, and told twice it is known by it. No other message of the whole chat has it: where each group counts for itself, put the group in front. For edited and withdrawn, id is of that event, and of is the message. Somebody who cannot be told to be of the company is unknown.',
  'send({ id, to: { place, person, topic }, text }) sends once and never tries again: { kind: "sent", id, place, topic }, topic being the thread it stands in, or its own id where it is the first of one, { kind: "refused", reason, gone? }, { kind: "too-soon", afterMs } or { kind: "unknown", reason }. place null means the private talk with person. Whatever leaves it open whether the message arrived, such as a broken connection or a time that ran out, is unknown and never refused.',
  'find({ id, to, text, since, byText }) looks for such a message: by id where about.carriesId, by its text where byText: { kind: "found", id, place, topic }, { kind: "not-there" } or { kind: "cannot" }.',
  'people({ find }) with find { name }, { group } or { id } answers { kind: "read", people: [{ id, name, title, outside }], groups: [{ id, name, outside }] }; an id that means nobody gives none.',
  'history({ place, topic, before, limit }) is there exactly where about.history is true: { kind: "read", messages: [{ id, from, text, at }], more }, oldest first.',
  'connect, card and buttons are not for a plugin of a tenant: nobody can be taken for the person there.',
].join(' ')

/** The point of platforms, and how the code of a tenant becomes one: it is called as the IM, and every answer is read before it is believed. They are put in one go: a plugin that saw the point alone would be judged by what its code gave raw, and stay failed. */
export const providerForm = (principal: (ctx: Context) => unknown): OfficialItem => ({
  point: GUEST_FORMS_POINT,
  key: IM_PROVIDERS_POINT,
  module: 'dist/cordis.js',
  export: 'imPlugin',
  put(ctx) {
    const item: GuestFormItem = {
      form: (made, context) =>
        guestProvider(
          typeof made === 'object' && made !== null && !Array.isArray(made)
            ? callerBound(made, CALLER, context.bind)
            : made,
          principal(ctx),
          wrong => context.reporting?.failed('return', wrong),
        ),
      gives: GIVES,
      example: IM_PROVIDER_EXAMPLE,
      trial:
        'Publish it, press 接上 on the IM page, fill in the token on the page of the plugin and what colleagues call the person on the page of the account; the account then says 连着.',
    }
    ;(ctx.get(dynamisKey) as DynamisService).put([
      declare(imProvidersContract),
      {
        point: GUEST_FORMS_POINT,
        key: IM_PROVIDERS_POINT,
        id: '',
        rank: 0,
        scope: deployment,
        digest: `${IM_PROVIDERS_POINT}@im`,
        lock: true,
        item,
      },
    ])
  },
})

const EXAMPLE = new URL('../skills/connect-im/example/', import.meta.url)
/** The example of the skill, where the tools look for one to copy: written once, and run by the cases every platform has to keep. */
export const houseExemplar: OfficialItem = {
  point: EXEMPLARS_POINT,
  key: 'house-chat',
  module: 'dist/cordis.js',
  export: 'imPlugin',
  make() {
    const files = Object.fromEntries(
      ['plugin.json', 'house.js'].map(name => [name, readFileSync(new URL(name, EXAMPLE), 'utf8')]),
    )
    const item: ExemplarItem = {
      title: 'The chat a company wrote itself, for the assistant to talk on',
      summary:
        'Puts a platform on im.providers: pulls what was said from a cursor, sends once, looks for what may have gone, finds people and reads a talk back, all through ports.outbound with a credential the code never sees.',
      files,
    }
    return { digest: canonicalDigest(files), item }
  },
}
