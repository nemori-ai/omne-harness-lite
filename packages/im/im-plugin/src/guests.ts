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
  '{ about, form: { title, steps? }, check, pull, send, people, find?, history? }. Each function takes one input, with ports on it, and reaches the chat only through ports.outbound; what it gets and gives stands at its own place: show im.providers/pull, and so on for each.',
  'No key is in the input: a key is a credential of server.outbound, named in the request.',
  'pull gives what was said since a cursor; send sends once, and says unknown where it may have arrived; history is there exactly where about.history is true.',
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
        'Publish it, press 接上 on the IM page, fill in the token on the page of the plugin and what colleagues call the person on the page of the account; the account then says 可用.',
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
