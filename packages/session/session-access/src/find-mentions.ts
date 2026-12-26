import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { MentionSearch, MentionThing, ThingsFound } from '@omne-harness/session-contract'
import {
  readCall,
  refused,
  UNAVAILABLE,
  type Admitted,
  type Answer,
  type Body,
  type Refusal,
} from './answers.ts'

export type FindMentionsPorts = Readonly<{
  admit(login: LoginIdentity, tenant: TenantId, session: string): Promise<Admitted | Refusal>
  mentions(): MentionSearch<Principal> | undefined
}>

type Name = 'search-mentions' | 'locate-mention'
type Looking = Readonly<{ access: Admitted['access']; search: MentionSearch<Principal> }>
type Found = Extract<Answer<'search-mentions'>, { outcome: 'succeeded' }>['body']
type SourceFound = Found['sources'][number]['answer']
type ThingBody = Extract<SourceFound, { kind: 'found' }>['things'][number]

/** Finding looks as the session does: whoever asks must first be one who may read the session. */
async function lookingFor<K extends Name>(
  ports: FindMentionsPorts,
  name: K,
  login: LoginIdentity,
  { tenant, session }: Body<K>,
): Promise<Looking | Answer<K>> {
  const admitted = await ports.admit(login, tenant, session)
  if ('outcome' in admitted) return admitted as Answer<K>
  const { access, faces } = admitted
  const read = await readCall(() => faces.work.readWaiting(access))
  if (read === 'basis-unavailable') return UNAVAILABLE as Answer<K>
  if ('failure' in read) return refused(name, read.failure)
  const search = ports.mentions()
  return search === undefined ? (UNAVAILABLE as Answer<K>) : { access, search }
}

const thingOf = (source: string, { isIgnored, isLink, ...thing }: MentionThing): ThingBody => ({
  ...thing,
  source,
  ignored: isIgnored,
  link: isLink,
})

const foundOf = (source: string, { kind, things, unattached, missing, end }: ThingsFound) => ({
  kind,
  things: things.map(thing => thingOf(source, thing)),
  unattached: unattached.map(each => ({ ...each, thing: thingOf(source, each.thing) })),
  missing,
  end,
})

export async function searchMentions(
  ports: FindMentionsPorts,
  login: LoginIdentity,
  body: Body<'search-mentions'>,
  signal: AbortSignal,
): Promise<Answer<'search-mentions'>> {
  const looking = await lookingFor(ports, 'search-mentions', login, body)
  if ('outcome' in looking) return looking
  const { opening, words, within = null, from = null, recent, used } = body
  const found = await readCall(() =>
    looking.search.find(looking.access, { opening, words, within, from, recent, used }, signal),
  )
  if (found === 'basis-unavailable' || found.kind === 'unavailable') return UNAVAILABLE
  const sources = found.sources.map(({ source, title, icon, answer }) => ({
    source,
    title,
    icon,
    answer: answer.kind === 'found' ? foundOf(source, answer) : answer,
  }))
  return { outcome: 'succeeded', body: { sources } }
}

export async function locateMention(
  ports: FindMentionsPorts,
  login: LoginIdentity,
  body: Body<'locate-mention'>,
  signal: AbortSignal,
): Promise<Answer<'locate-mention'>> {
  const looking = await lookingFor(ports, 'locate-mention', login, body)
  if ('outcome' in looking) return looking
  const located = await readCall(() => looking.search.locate(looking.access, body.at, signal))
  if (located === 'basis-unavailable' || located.kind === 'unavailable') return UNAVAILABLE
  const { found } = located
  return {
    outcome: 'succeeded',
    body: { thing: found && thingOf(found.source, found.thing) },
  }
}
