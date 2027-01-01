import { type HistoryAnswer } from '@omne-harness/im-contract'
import type { UsedAccounts } from './accounts.ts'
import type { Deps } from './deps.ts'
import type { Owed } from './records.ts'

const LATEST = 20
const ELSEWHERE = '说了什么，在「IM」页的往来里点开看。'
type Message = Extract<HistoryAnswer, { kind: 'read' }>['messages'][number]

/** What was said since the assistant spoke last. */
const unanswered = (messages: readonly Message[]): readonly Message[] =>
  messages
    .slice(messages.findLastIndex(({ from }) => from.kind === 'bot') + 1)
    .filter(({ text }) => text !== '')

/** Words a conversation was given are kept no more: where nobody answered them, the person reads them as the platform has them now. */
export function createTelling(
  { store, notices }: Pick<Deps, 'store' | 'notices'>,
  accounts: UsedAccounts,
) {
  async function saidThere(tenant: string, id: string): Promise<readonly Message[]> {
    const read = await store.exchange(tenant, id)
    if (read.kind !== 'read' || read.value === null || read.value.place.id === '') return []
    const { account, place, topic } = read.value
    const used = await accounts.of(tenant, account)
    if (used.kind !== 'done' || used.value.provider.history === undefined) return []
    const { provider, access } = used.value
    const back = await provider.history?.({ ...access, place, topic, before: null, limit: LATEST })
    return back?.kind === 'read' ? unanswered(back.messages) : []
  }

  async function whole(tenant: string, owed: Owed): Promise<Owed> {
    if (owed.kind !== 'left-unanswered' || owed.text !== '' || owed.exchange === null) return owed
    const said = await saidThere(tenant, owed.exchange).catch(() => [])
    if (said.length === 0) return { ...owed, text: ELSEWHERE }
    return {
      ...owed,
      who: [...new Set(said.map(({ from }) => from.name))].join('、'),
      text: said.map(({ from, text }) => `${from.name}：${text}`).join('\n'),
    }
  }

  return async (tenant: string, owed: Owed): Promise<'settled' | 'unknown'> =>
    notices.tell(tenant, await whole(tenant, owed))
}
