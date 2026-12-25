import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import type { PlaceRefusal, Together } from './attached-here.ts'
import type { Notice } from './session-machine.ts'
import type { KeptItem } from './place-memory.ts'

type Client = ClientOf<SessionProtocol>
export type CreateAnswer = Awaited<ReturnType<Client['create-session']>>
type CreateBody = Parameters<Client['create-session']>[0]
export type CreateResource = NonNullable<CreateBody['resource']>

/** What a new session is created with; a part left out is the definition's own. */
export type CreateChoice = Readonly<{ definition?: string; model?: string }> & CreatePlace
type Several = readonly [KeptItem, ...KeptItem[]]
export type CreatePlace = Readonly<{ resource?: CreateResource; places?: Several }>
export type MadeAnswer =
  | CreateAnswer
  | (Readonly<{ outcome: 'not-together' }> & Omit<Extract<Together, { kind: 'refused' }>, 'kind'>)
  | Readonly<{ outcome: 'together-unknown' }>
export type PlacedChoice = CreateChoice & Readonly<{ resource: CreateResource }>

export type Placeless =
  | Readonly<{ kind: 'one'; reason: string; choice: PlacedChoice }>
  | Readonly<{
      kind: 'several'
      refused: readonly PlaceRefusal[]
      places: Several
      choice: CreateChoice
    }>

export const NOT_KNOWN_TOGETHER: Notice = {
  kind: 'unknown',
  text: '不知道要带的那几个工作区备好没有，会话还没有建。',
}

export function notTogether(
  { places, ...choice }: CreateChoice,
  { places: refusals, text }: Extract<MadeAnswer, { outcome: 'not-together' }>,
): Readonly<{ notice: Notice; placeless?: Placeless }> {
  const notice: Notice = { kind: 'refused', text: `没有建成会话：${text}。` }
  return places === undefined || refusals.length === 0
    ? { notice }
    : { notice, placeless: { kind: 'several', refused: refusals, places, choice } }
}

export const keptGone = (choice: CreateChoice, answer: CreateAnswer): string | undefined =>
  choice.places !== undefined && answer.outcome === 'invalid' && answer.body.resource !== undefined
    ? '备好的那几个工作区已经用不了，再建一次'
    : undefined

export function placelessOf(choice: CreateChoice, answer: CreateAnswer): Placeless | null {
  const refusal = answer.outcome === 'invalid' ? answer.body.resource : undefined
  const { resource } = choice
  if (refusal === undefined || resource === undefined) return null
  return { kind: 'one', reason: refusal.reason, choice: { ...choice, resource } }
}
