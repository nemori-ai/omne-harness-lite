import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import type { PlaceRefusal, Together } from './attached-here.ts'
import { NOT_SENT, refused, statedReason } from './notices.ts'
import type { Notice, Words } from './session-machine.ts'
import type { KeptItem } from './place-memory.ts'
import { reasonText } from './resource-reasons.ts'

type Client = ClientOf<SessionProtocol>
export type CreateAnswer = Awaited<ReturnType<Client['create-session']>>
type CreateBody = Parameters<Client['create-session']>[0]
export type CreateResource = NonNullable<CreateBody['resource']>

/** What a new session is created with; a part left out is the definition's own. */
export type CreateChoice = Readonly<{ definition?: string; model?: string }> & CreatePlace
type Several = readonly [KeptItem, ...KeptItem[]]
/** `resourceName`: how a person calls the one it starts in. `leftOut`: the names of those it was to start with and does not, at a server that takes only one. */
export type CreatePlace = Readonly<{
  resource?: CreateResource
  resourceName?: string
  places?: Several
  leftOut?: readonly string[]
}>
export type MadeAnswer =
  | CreateAnswer
  | (Readonly<{ outcome: 'not-together' }> & Omit<Extract<Together, { kind: 'refused' }>, 'kind'>)
  | Readonly<{ outcome: 'together-unknown' }>

/** No session was made, why, and what it can still be made with. `first`: the words it was to begin with, which wait for the one made after all. */
export type Placeless = Readonly<{ text: string; first: Words | null; choice: CreateChoice }> &
  (
    | Readonly<{ kind: 'one' | 'whole' }>
    | Readonly<{ kind: 'several'; refused: readonly PlaceRefusal[]; places: Several }>
  )

export const NOT_KNOWN_TOGETHER: Notice = {
  kind: 'unknown',
  text: '不知道要带的那几个工作区备好没有，会话还没有建。',
}
const NOT_MADE = '没有建成会话：'
const NO_LONGER = '要带的那几个工作区刚才备好了，建的时候又用不了了'

/** What can still be started with when some of the several cannot. `main`: whether the main one is among those left. */
export function leftOf(
  places: readonly KeptItem[],
  refused: readonly PlaceRefusal[],
): Readonly<{ left: readonly KeptItem[]; main: boolean; why: string }> {
  const why = new Map(refused.map(({ at, reason }) => [at, reason]))
  const said = places.flatMap(({ name }, at) =>
    why.has(at) ? [`「${name}」${why.get(at) ?? ''}`] : [],
  )
  return { left: places.filter((_, at) => !why.has(at)), main: !why.has(0), why: said.join('；') }
}

type Refused = Exclude<MadeAnswer, { outcome: 'succeeded' | 'together-unknown' }>
type NotMade = Readonly<{ notice: Notice; placeless?: Placeless }>

function refusedNotice(
  choice: CreateChoice,
  answer: Exclude<Refused, { outcome: 'not-together' }>,
) {
  const { resource, resourceName, places } = choice
  if (answer.outcome === 'unavailable') return NOT_SENT('建会话的请求')
  if (answer.outcome !== 'invalid' || answer.body.resource === undefined)
    return refused(answer.outcome, NOT_MADE, statedReason(answer))
  const named = resource === undefined || resourceName === undefined ? '' : `「${resourceName}」`
  const why =
    places === undefined ? `${named}${reasonText(answer.body.resource.reason)}` : NO_LONGER
  return { kind: 'refused', text: `${NOT_MADE}${why}。` } as const
}

export function notMade(choice: CreateChoice, first: Words | null, answer: Refused): NotMade {
  if (answer.outcome === 'not-together') {
    const { places } = choice
    const isNamed = places !== undefined && answer.places.length > 0
    const why = isNamed ? leftOf(places, answer.places).why : answer.text
    const notice: Notice = { kind: 'refused', text: `${NOT_MADE}${why}。` }
    const told = { text: notice.text, first, choice }
    return {
      notice,
      placeless: isNamed
        ? { ...told, kind: 'several', refused: answer.places, places }
        : { ...told, kind: 'whole' },
    }
  }
  const notice = refusedNotice(choice, answer)
  const isOne = answer.outcome === 'invalid' && answer.body.resource !== undefined
  const kind = isOne && choice.places === undefined ? 'one' : 'whole'
  // With nothing of it to keep, 新建会话 is as good as making it again from here.
  if (kind === 'whole' && first === null && choice.places === undefined) return { notice }
  return { notice, placeless: { kind, text: notice.text, first, choice } }
}
