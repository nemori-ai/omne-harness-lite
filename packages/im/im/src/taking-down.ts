import type { Dispatch, Exchange, Heard } from '@omne-harness/im-contract'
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

const wordOf = (exchange: Exchange, account: string, heard: Heard): Word => ({
  id: heard.id,
  account,
  exchange: exchange.id,
  no: exchange.heard + 1,
  kind: heard.kind,
  of: heard.of,
  from: heard.from,
  own: false,
  meanwhile: exchange.state === 'taken',
  text: heard.text,
  files: heard.files,
  at: heard.at,
})
export const heardIn = (exchange: Exchange, account: string, heard: Heard): WriteCommand => ({
  exchange: {
    ...exchange,
    heard: exchange.heard + 1,
    outsiders:
      exchange.outsiders || heard.from.kind === 'outsider' || heard.from.kind === 'unknown',
    lastAt: heard.at > exchange.lastAt ? heard.at : exchange.lastAt,
  },
  word: wordOf(exchange, account, heard),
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

export function commandOf(
  dispatch: Exclude<Dispatch, { kind: 'ignore' | 'binding' | 'card' | 'change' }>,
  exchange: Exchange,
  heard: Heard,
  use: AccountInUse,
): WriteCommand | null {
  if (dispatch.kind === 'tell')
    return told(dispatch.what === 'late' ? 'late' : 'somebody-looks-for-you', exchange, {
      use,
      heard,
    })
  if (dispatch.kind === 'open') return heardIn(exchange, use.account, heard)
  const { step } = dispatch
  const next = step.kind === 'to' ? step.next : exchange
  if (step.along.tells !== null) return told(step.along.tells, exchange, { use, heard })
  if (step.along.word === 'drop' && step.kind === 'stays') return null
  return step.along.word === 'drop' ? { exchange: next } : heardIn(next, use.account, heard)
}

/** An exchange that ends or stops lets go of the words it kept; what nobody answered goes to the person first. */
export function endedWith(
  before: Exchange,
  next: Exchange,
  tells: Owed['kind'] | null,
  kept: readonly Word[],
  at: string,
): WriteCommand {
  const words = kept.filter(({ kind }) => kind !== 'withdrawn')
  const who = [...new Set(words.map(({ from }) => from.name))].join('、')
  const text = words.map(word => `${word.from.name}：${saidIn(word)}`).join('\n')
  const heard = { ...next, given: next.heard, answered: next.heard, handing: null }
  return {
    exchange: heard,
    forgets: { exchange: before.id, upTo: before.heard },
    owes:
      tells === null
        ? []
        : [owedOf(tells, `${before.id}/${String(before.version)}`, before, { who, text, at })],
  }
}
