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

/** What was said while nobody was here is fetched piece by piece and told as one. */
function asOne(owed: readonly Owed[]): Owed | undefined {
  const [first] = owed
  if (first === undefined || owed.length === 1) return first
  const lines = owed.map(({ who, place, text }) =>
    who === place ? `${who}：${text}` : `${who} 在「${place}」：${text}`,
  )
  return { ...first, who: '', place: '', text: lines.join('\n') }
}

export function createTelling(
  { store, notices, clock, limits }: Pick<Deps, 'store' | 'notices' | 'clock' | 'limits'>,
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

  /** Words a conversation was given are kept no more: where nobody answered them, the person reads them as the platform has them now. */
  async function whole(tenant: string, owed: Owed): Promise<Owed> {
    const isOfWords = owed.kind === 'left-unanswered' || owed.kind === 'not-answered'
    if (!isOfWords || owed.text !== '' || owed.exchange === null) return owed
    const said = await saidThere(tenant, owed.exchange).catch(() => [])
    if (said.length === 0) return { ...owed, text: ELSEWHERE }
    return {
      ...owed,
      who: [...new Set(said.map(({ from }) => from.name))].join('、'),
      text: said.map(({ from, text }) => `${from.name}：${text}`).join('\n'),
    }
  }

  const gathering = new Map<string, Readonly<{ count: number; since: number }>>()
  /** Whether more of it may still be coming in. */
  function isGathering(tenant: string, { length: count }: readonly Owed[]): boolean {
    const now = Date.parse(clock.now())
    const before = gathering.get(tenant)
    if (count === 0) return gathering.delete(tenant) && false
    if (before?.count !== count) gathering.set(tenant, { count, since: now })
    return before?.count !== count || now - before.since < limits.gatherMs
  }

  const tell = (tenant: string, owed: Owed): Promise<'settled' | 'unknown'> =>
    notices.tell(tenant, owed).catch(() => 'unknown' as const)

  /** Tells the person what they are owed, and answers which of it somebody took. */
  return async (tenant: string, owed: readonly Owed[]): Promise<readonly string[]> => {
    const late = owed.filter(({ kind }) => kind === 'late')
    const settled: string[] = []
    for (const one of owed)
      if (one.kind !== 'late' && (await tell(tenant, await whole(tenant, one))) === 'settled')
        settled.push(one.id)
    const all = isGathering(tenant, late) ? undefined : asOne(late)
    if (all === undefined || (await tell(tenant, all)) !== 'settled') return settled
    gathering.delete(tenant)
    return [...settled, ...late.map(({ id }) => id)]
  }
}
