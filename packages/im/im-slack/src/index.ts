import type {
  AccountAccess,
  AccountFault,
  Checked,
  ImProvider,
  Self,
} from '@omne-harness/im-contract'
import { faultOf, KEYS, readerOf, SLACK, writerOf, type SlackEnvironment } from './client.ts'
import { LinkFault, linkTo } from './link.ts'
import { BOT_SCOPES, SLACK_FORM } from './manifest.ts'
import { historyOf, peopleOf } from './read.ts'
import { cardOnce, findSent, recard, sendOnce } from './send.ts'

export { KEYS as SLACK_KEYS, SLACK, type SlackEnvironment } from './client.ts'
export { LinkFault } from './link.ts'
export { manifestLink, slackManifest } from './manifest.ts'

const bot = ({ keys }: AccountAccess): string => keys[KEYS.bot] ?? ''

/** Who the bot is. Asked of Slack at each use: it is one light call, and nothing of an account is held here. */
async function selfOf(on: AccountAccess, environment: SlackEnvironment) {
  const said = await readerOf(bot(on), environment).auth.test()
  const self: Self = {
    id: said.user_id ?? '',
    name: said.user ?? '',
    bot: said.bot_id ?? null,
    team: said.team_id ?? null,
  }
  return { self, scopes: said.response_metadata?.scopes }
}

async function check(on: AccountAccess, environment: SlackEnvironment): Promise<Checked> {
  const missing = Object.values(KEYS).filter(key => (on.keys[key] ?? '') === '')
  if (missing.length > 0)
    return { kind: 'fault', faults: missing.map(what => ({ kind: 'key-missing', what })) }
  const faults: AccountFault[] = []
  const found = await selfOf(on, environment).catch((error: unknown) => {
    faults.push(faultOf(error, KEYS.bot))
    return null
  })
  // Slack says with each answer what the bot may do. Where it does not say, the use will tell.
  if (found?.scopes !== undefined)
    for (const what of BOT_SCOPES)
      if (!found.scopes.includes(what)) faults.push({ kind: 'permission-missing', what })
  await readerOf(on.keys[KEYS.app] ?? '', environment)
    .apps.connections.open({})
    .catch((error: unknown) => faults.push(faultOf(error, KEYS.app)))
  return found === null || faults.length > 0
    ? { kind: 'fault', faults }
    : { kind: 'ready', self: found.self }
}

/** Slack, hearing over Socket Mode and sending over the Web API. */
export function createSlackProvider(
  environment: SlackEnvironment = SLACK,
): ImProvider & Required<Pick<ImProvider, 'connect'>> {
  const reader = (on: AccountAccess) => readerOf(bot(on), environment)
  const withSelf = async (on: AccountAccess) => (await selfOf(on, environment)).self
  const unavailable = { kind: 'unavailable', reason: 'unreachable' } as const
  return {
    form: SLACK_FORM,
    about: {
      hearsUnaddressed: true,
      topics: true,
      history: true,
      startsTalks: true,
      buttons: true,
      speaksAs: 'assistant',
      maxChars: 4_000,
      carriesId: true,
    },
    check: on => check(on, environment),
    async connect(on) {
      const self = await withSelf(on).catch((error: unknown) => {
        throw new LinkFault(faultOf(error, KEYS.bot))
      })
      return linkTo({ ...on, self, reader: reader(on), environment })
    },
    send: input => sendOnce(writerOf(bot(input), environment), input),
    card: input => cardOnce(writerOf(bot(input), environment), input),
    recard: input => recard(reader(input), input),
    async find(input) {
      const self = await withSelf(input).catch(() => null)
      return self === null ? { kind: 'not-there' } : findSent(reader(input), self.bot, input)
    },
    async history(input) {
      const self = await withSelf(input).catch(() => null)
      return self === null ? unavailable : historyOf(reader(input), self, input)
    },
    async people(input) {
      const self = await withSelf(input).catch(() => null)
      return self === null ? unavailable : peopleOf(reader(input), self, input)
    },
  }
}
