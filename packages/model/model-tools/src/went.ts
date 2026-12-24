// What a finished question says of the way it really went: which way gave the answer, how long it took and what it cost.
// It is read from the dispatches Model keeps, so it says what happened, not what was meant to.
import { askedDispatches, type DispatchRecord } from '@omne-harness/model-contract'

const NOT_KNOWN = 'not known yet'

function lasted(from: string | null | undefined, to: string | null | undefined): string | null {
  const span = Date.parse(to ?? '') - Date.parse(from ?? '')
  if (!Number.isFinite(span) || span < 0) return null
  const seconds = Math.round(span / 1000)
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`
}

/** What a dispatch cost, where that is known; null where it is not. */
export function knownCost(record: Pick<DispatchRecord, 'account'>): string | null {
  const items = record.account?.cost ?? []
  const said = items.flatMap(item =>
    item.state === 'unknown'
      ? []
      : [`${item.lexeme} ${item.unit}${item.state === 'known' ? '' : ' by list price'}`],
  )
  return said.length === 0 ? null : said.join(' + ')
}
const costOf = (record: DispatchRecord): string => knownCost(record) ?? NOT_KNOWN

/** What a chat read of a kept opening and what it left there, in tokens; what the upstream does not report is left out. */
function cachedOf(record: DispatchRecord): string {
  const counted = (word: string, name: string): string[] => {
    const item = record.account?.usage.find(each => each.name === name)
    return item?.state === 'known' ? [`${word}: ${item.lexeme} tokens`] : []
  }
  const said = [...counted('cache read', 'cache-read'), ...counted('cache written', 'cache-write')]
  return said.length === 0 ? '' : `; ${said.join(', ')}`
}

const took = (records: readonly DispatchRecord[]): string => {
  const span = lasted(records[0]?.instants?.sent, records.at(-1)?.instants?.ended)
  return span === null ? '' : ` and took ${span}`
}

/** Why the batch gave nothing, and whether it may be charged all the same. */
function givenUp(batch: DispatchRecord): string {
  const { terminal } = batch
  const fault = terminal?.kind === 'failed' ? terminal.fault : null
  const refused = batch.job === undefined && fault?.cause === 'input-rejected'
  const why =
    fault === null
      ? 'it was stopped'
      : fault.diagnostic === 'job-deadline'
        ? 'nothing came in the time the tenant allows'
        : fault.cause === 'runtime-lost'
          ? 'whether it arrived is not known'
          : fault.diagnostic
  const cost = costOf(batch)
  const charge = refused
    ? 'It was not accepted, so nothing is charged for it.'
    : cost === NOT_KNOWN
      ? 'It may still be charged; what it costs is not known yet.'
      : `It cost ${cost}.`
  return `The batch interface gave no answer: ${why}. ${charge}`
}

/** The way a question went, in one or two sentences; null when Model keeps no dispatch of it. */
export function wentOf(records: readonly DispatchRecord[], purpose: string): string | null {
  const asked = askedDispatches(records)
  const batch = asked.find(record => record.batch === true)
  const last = asked.at(-1)
  if (last === undefined) return null
  const cached = purpose === 'chat' ? cachedOf(last) : ''
  if (last === batch)
    return `It went through the batch interface${took([batch])}; cost: ${costOf(batch)}${cached}.`
  const normal = asked.filter(record => record !== batch)
  const sent =
    normal.length === 1 ? 'a normal request' : `a normal request, sent ${normal.length} times,`
  if (batch === undefined)
    return `It went as ${sent}${took(normal)}; cost: ${costOf(last)}${cached}.`
  return `${givenUp(batch)} The question then went as ${sent}${took(normal)}; cost: ${costOf(last)}${cached}.`
}
