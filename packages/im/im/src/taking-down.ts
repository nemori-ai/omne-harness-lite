import { isOutside, type Dispatch, type Exchange, type Heard } from '@omne-harness/im-contract'
import type { WriteCommand } from './command.ts'
import type { AccountInUse } from './ports.ts'
import type { Owed, Word } from './records.ts'

/** What somebody said, for the person to read: a file alone is said too. */
const saidIn = ({ text, files }: Pick<Word, 'text' | 'files'>): string =>
  [text, ...files.map(({ name }) => `［附件：${name}］`)].filter(Boolean).join('\n')
const nameOf = ({ place, with: other }: Pick<Exchange, 'place' | 'with'>): string =>
  other?.name ?? place.name
export const owedOf = (
  kind: Owed['kind'],
  id: string,
  exchange: Exchange,
  about: Readonly<{ who: string; text: string; at: string }>,
): Owed => ({ id: `${kind}/${id}`, kind, exchange: exchange.id, place: nameOf(exchange), ...about })

export const opened = (
  id: string,
  account: string,
  {
    place,
    topic,
    from,
    at,
  }: Pick<Heard, 'place' | 'topic' | 'at'> & Readonly<{ from: Pick<Heard['from'], 'id' | 'name'> }>,
): Exchange => ({
  id,
  account,
  place,
  with: place.kind === 'private' ? { id: from.id, name: from.name } : null,
  topic,
  state: 'talking',
  why: null,
  home: { kind: 'reply', session: null },
  heard: 0,
  given: 0,
  batch: null,
  answered: 0,
  handing: null,
  noted: false,
  outsiders: false,
  onlyDrafts: false,
  introduced: false,
  sentAt: [],
  lastAt: at,
  version: 0,
})

const wordOf = (exchange: Exchange, account: string, heard: Heard, own = false): Word => ({
  id: heard.id,
  account,
  exchange: exchange.id,
  no: exchange.heard + 1,
  kind: heard.kind,
  of: heard.of,
  from: heard.from,
  own,
  meanwhile: exchange.state === 'taken',
  text: heard.text,
  files: heard.files,
  at: heard.at,
})
/** Whose words they are, and whether they were said too long ago. */
type From = Readonly<{ isThem: boolean; isLate: boolean }>
const COLLEAGUE: From = { isThem: false, isLate: false }
/** Words from long ago that nobody was given yet go with the new one: the person reads the answer to both. */
const staysDraft = ({ onlyDrafts, given, heard: no }: Exchange, { kind }: Heard, own: boolean) =>
  onlyDrafts && (own || kind !== 'said' || given < no)
export const heardIn = (
  exchange: Exchange,
  account: string,
  heard: Heard,
  { isThem: own, isLate }: From = COLLEAGUE,
): WriteCommand => ({
  exchange: {
    ...exchange,
    heard: exchange.heard + 1,
    outsiders: exchange.outsiders || (!own && isOutside(heard.from.kind)),
    onlyDrafts: staysDraft(exchange, heard, own) || (!own && isLate),
    lastAt: heard.at > exchange.lastAt ? heard.at : exchange.lastAt,
  },
  word: wordOf(exchange, account, heard, own),
})
export const closed = (exchange: string, account: string, heard: Heard): Word => ({
  ...wordOf(opened(exchange, account, heard), account, heard),
  no: 0,
  text: '',
  files: [],
})

function told(
  what: Owed['kind'],
  exchange: Exchange,
  { use, heard }: Readonly<{ use: AccountInUse; heard: Heard }>,
): WriteCommand {
  const about = { who: heard.from.name, text: saidIn(heard), at: heard.at }
  return {
    word: closed(exchange.id, use.account, heard),
    owes: [owedOf(what, `${use.account}/${heard.id}`, exchange, about)],
  }
}

/** Kept with its words until the person picks it, and told to them. */
function keptFor(
  exchange: Exchange,
  on: Readonly<{ use: AccountInUse; heard: Heard }>,
): WriteCommand {
  const { home } = exchange
  const next: Exchange = {
    ...exchange,
    state: 'stopped',
    why: 'late',
    home: home?.kind === 'reply' ? home : { kind: 'reply', session: null },
    noted: false,
  }
  const from = { isThem: false, isLate: true }
  return { ...told('late', exchange, on), ...heardIn(next, on.use.account, on.heard, from) }
}

export function commandOf(
  dispatch: Exclude<Dispatch, { kind: 'ignore' | 'binding' | 'card' | 'change' }>,
  exchange: Exchange,
  heard: Heard,
  { use, ...from }: Readonly<{ use: AccountInUse }> & From,
): WriteCommand | null {
  if (dispatch.kind === 'tell')
    return told(dispatch.what === 'late' ? 'late' : 'somebody-looks-for-you', exchange, {
      use,
      heard,
    })
  if (dispatch.kind === 'kept') return keptFor(exchange, { use, heard })
  if (dispatch.kind === 'open') return heardIn(exchange, use.account, heard, from)
  const { step } = dispatch
  const next = step.kind === 'to' ? step.next : exchange
  // Who hands it back by naming the assistant says in the same breath what it is to do.
  if (from.isThem && next.state === 'talking') return heardIn(next, use.account, heard, from)
  if (step.along.tells !== null) return told(step.along.tells, exchange, { use, heard })
  if (step.along.word === 'drop' && step.kind === 'stays') return null
  return step.along.word === 'drop' ? { exchange: next } : heardIn(next, use.account, heard, from)
}

/** An exchange that ends or stops lets go of the words it kept; what nobody answered goes to the person first. */
export function endedWith(
  before: Exchange,
  next: Exchange,
  tells: Owed['kind'] | null,
  kept: readonly Word[],
  at: string,
): WriteCommand {
  const words = kept.filter(({ kind, own }) => kind !== 'withdrawn' && kind !== 'unmade' && !own)
  const isOnlyTheirs = words.length === 0 && kept.some(({ own }) => own)
  const who = [...new Set(words.map(({ from }) => from.name))].join('、')
  const text = words.map(word => `${word.from.name}：${saidIn(word)}`).join('\n')
  const heard = { ...next, given: next.heard, answered: next.heard, handing: null }
  return {
    exchange: heard,
    forgets: { exchange: before.id, upTo: before.heard },
    owes:
      tells === null || isOnlyTheirs
        ? []
        : [owedOf(tells, `${before.id}/${String(before.version)}`, before, { who, text, at })],
  }
}
