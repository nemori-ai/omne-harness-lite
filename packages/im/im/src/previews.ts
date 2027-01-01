import {
  wholeText,
  type Exchange,
  type ImExchanges,
  type ImOutcome,
  type Place,
  type Preview,
  type Target,
} from '@omne-harness/im-contract'
import type { Used } from './accounts.ts'
import { done } from './answers.ts'
import type { createFinding } from './finding.ts'

const LAST = 10
/** What a colleague said last, for the person to see what is being answered. */
async function saidLast(
  { provider, access }: Used,
  exchange: Exchange,
): Promise<Pick<Preview, 'answers' | 'by'>> {
  const nothing = { answers: null }
  const { place, topic } = exchange
  if (provider.history === undefined || place.id === '') return nothing
  const read = await provider
    .history({ ...access, place, topic, before: null, limit: LAST })
    .catch(() => null)
  if (read?.kind !== 'read') return nothing
  const last = read.messages.findLast(({ from }) => from.kind !== 'bot')
  return last === undefined ? nothing : { answers: last.text, by: last.from.name }
}

export const shownAs = ({ kind }: Place, name: string): string =>
  kind === 'group' ? `#${name.replace(/^#/u, '')}` : name
export const whole = (
  { use, provider: { about } }: Used,
  text: string,
  introduced: boolean,
): string => wholeText(text, { person: use.person, about, introduced })

/** What would be said, as the person reads it before it goes. */
export function createPreviews(
  { starting, going }: ReturnType<typeof createFinding>,
  answeredBy: (tenant: string, session: string) => Promise<ImOutcome<string>>,
): ImExchanges['preview'] {
  async function previewOfStart(
    tenant: string,
    { text, target }: Readonly<{ text: string; target: Target }>,
  ): Promise<ImOutcome<Preview>> {
    const start = await starting(tenant, target)
    if (start.kind !== 'done') return start
    const { used, named, before, introduced } = start.value
    return done({
      account: used.use.account,
      exchange: before,
      to: shownAs(named.place, named.place.name),
      outside: named.from.outside || before?.outsiders === true,
      answers: null,
      text: whole(used, text, introduced),
    })
  }

  async function previewOfNext(
    tenant: string,
    { text, exchange: id }: Readonly<{ text: string; exchange: string }>,
  ): Promise<ImOutcome<Preview>> {
    const found = await going(tenant, id)
    if (found.kind !== 'done') return found
    const { used, exchange } = found.value
    return done({
      account: used.use.account,
      exchange,
      to: shownAs(exchange.place, exchange.with?.name ?? exchange.place.name),
      outside: exchange.outsiders,
      ...(await saidLast(used, exchange)),
      text: whole(used, text, exchange.introduced),
    })
  }

  return async (tenant, said) => {
    if ('target' in said) return previewOfStart(tenant, said)
    if ('exchange' in said) return previewOfNext(tenant, said)
    const found = await answeredBy(tenant, said.answers)
    if (found.kind !== 'done') return found
    return previewOfNext(tenant, { text: said.text, exchange: found.value })
  }
}
