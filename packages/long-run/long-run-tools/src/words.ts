import {
  askIdOf,
  askLine,
  itemLine,
  short,
  standsOf,
  withAgent,
  type Ask,
  type AskId,
  type Done,
  type Row,
  type Shown,
  type Stands,
} from '@omne-harness/long-run-contract'
import type { LongRunCommandName } from './protocol.ts'

export const longRunDescription = [
  'Keeps what a person asked for when one conversation carries work for hours, days or weeks: each thing they asked, what became of each word they said since, and what shows it is done. It survives compactions and new sessions.',
  'It needs a book, and the person decides whether this conversation has one. If they have not opened it, `open` asks them and waits for the answer, so call it at the start, while they are likely still there. Do not open one for a question or for work that ends in this sitting. Once open it stays open, and a turn does not end while something is still in your hands.',
].join('\n')

export const longRunSummaries: Readonly<Record<LongRunCommandName, string>> = {
  help: 'How to use it, or one command.',
  show: 'What is asked, what is still open, and how to look again at what is done. asks: those in full.',
  open: 'Ask the person for a book, with the asks you would write in it. One ask is one thing they could call right or wrong on its own.',
  record:
    'Say what the person\'s words (W) and the changes others made (C) became. words: "new" for all without an outcome, or their numbers. asks: new ones. changes: a new wording, looser: true when it asks for less than before. drops: no longer wanted. reopens: they say it is not right. answers: the asks they answered here. mended: what you changed because a file changed. aside: why there is nothing to do. next: where to go on and what did not work, kept for whoever takes over. A looser wording and a drop ask the person first.',
  done: 'Say asks are met. saw: what you see in the result now, not what you did. again: how anyone can look again, or null when nobody can. calls: the ids of the calls you looked with, from recent tool calls.',
  wait: 'Put an ask in the hands of the person, of a time or of an event, or take it back with null. The person gets a card; go on with other work, the answer comes to you. options: the choices you see. ifNoAnswer: what you will do if they do not answer.',
}

const count = (many: number, what: string): string => `${String(many)} ${what}`

/** What is still open and in whose hands, in one line. */
export function openLine(stands: Stands): string {
  const mine = withAgent(stands)
  const of = (by: Row['with']) => stands.open.filter(row => row.with === by)
  const named = (rows: readonly Row[]) => rows.map(({ id }) => id).join(', ')
  const parts = [
    mine.length > 0 ? `${count(mine.length, 'with you')} (${named(mine)})` : '',
    of('person').length > 0
      ? `${count(of('person').length, 'with the person')} (${named(of('person'))})`
      : '',
    of('time').length + of('event').length > 0
      ? `${count(of('time').length + of('event').length, 'waiting')} (${named([...of('time'), ...of('event')])})`
      : '',
    stands.items.length > 0
      ? `${count(stands.items.length, 'without an outcome')} (${stands.items.map(({ id }) => id).join(', ')})`
      : '',
  ].filter(part => part !== '')
  return parts.length === 0 ? 'Nothing is open.' : `Open: ${parts.join('; ')}.`
}

const LIFTED = {
  lifted: 'handoffs are no longer limited',
  locked:
    'handoffs stay limited: the organization keeps the limit, so the work may stop there and go on when the person comes',
  refused: 'handoffs stay limited',
  unknown: 'whether handoffs are still limited is not known',
} as const

export function openedText({ book, lifted }: Done, recalled: boolean, now: string): string {
  const stands = standsOf(book, now)
  const all = [...stands.open, ...stands.met, ...stands.unchecked].map(({ id }) => id)
  return [
    recalled
      ? 'It is open already, as it stands.'
      : `Open. ${all.join(', ')} stand as you wrote them; ${LIFTED[lifted ?? 'unknown']}.`,
    'If this will take days, read the skill long-running-work before you go on.',
    openLine(stands),
  ].join('\n')
}

function touchedLine(ask: Ask): string {
  const id = askIdOf(ask.no)
  const { standing } = ask
  if (standing.kind === 'dropped') return `${id} is dropped.`
  if (standing.kind === 'met')
    return standing.evidence.again === null
      ? `${id} taken as done, listed for the person as something nobody can look at again.`
      : `${id} met.`
  const wording = ask.revision === 1 ? '' : ` (wording ${String(ask.revision)})`
  if (standing.kind === 'waits')
    return standing.wait.for === 'person'
      ? `${id} is with the person.`
      : `${id} waits for ${standing.wait.for === 'time' ? standing.wait.until : standing.wait.event}.`
  return `${id} is with you${wording}: ${short(ask.says, 160)}`
}

/** What a write moved, then what is open. An ask that lost its evidence says so: that is the thing to look at again. */
export function wroteText(done: Done, before: string, now: string): string {
  const { book, touched } = done
  const byId = new Map(book.asks.map(ask => [askIdOf(ask.no), ask]))
  const moved = touched.flatMap(id => byId.get(id) ?? [])
  const reworded = moved.filter(ask => ask.was !== null && ask.standing.kind === 'open')
  return [
    before,
    ...moved.map(touchedLine),
    ...reworded.map(
      ask =>
        `Look again at what was written before ${askIdOf(ask.no)} changed: it said "${short(ask.was ?? '', 160)}".`,
    ),
    openLine(standsOf(book, now)),
  ]
    .filter(line => line !== '')
    .join('\n')
}

function fullText({ ask, ...row }: Row): string {
  const { standing } = ask
  return [
    `${row.id} (wording ${String(ask.revision)}): ${ask.says}`,
    ask.was === null ? '' : `  before: ${ask.was}`,
    ask.next === null ? '' : `  next: ${ask.next}`,
    standing.kind === 'open' && standing.back !== null ? `  came back: ${standing.back.why}` : '',
    standing.kind === 'met' ? `  saw: ${standing.evidence.saw}` : '',
    standing.kind === 'met' ? `  look again: ${standing.evidence.again ?? 'nobody can'}` : '',
    standing.kind === 'waits' && standing.wait.for === 'person'
      ? `  asked: ${standing.wait.question}\n  if there is no answer: ${standing.wait.ifNoAnswer}`
      : '',
  ]
    .filter(line => line !== '')
    .join('\n')
}

export function shownText(
  { book, quotes, now }: Shown,
  only: readonly AskId[] | undefined,
): string {
  const stands = standsOf(book, now)
  const all = [...stands.open, ...stands.met, ...stands.unchecked]
  if (only !== undefined) {
    const missing = only.filter(id => !all.some(row => row.id === id))
    const none = missing.length === 0 ? [] : [`Not in the book: ${missing.join(', ')}.`]
    return [...all.filter(row => only.includes(row.id)).map(fullText), ...none].join('\n')
  }
  const list = (title: string, lines: readonly string[]) =>
    lines.length === 0 ? [] : [title, ...lines.map(line => `  ${line}`)]
  return [
    openLine(stands),
    ...list(
      'Without an outcome:',
      stands.items.map(each => itemLine(each, quotes)),
    ),
    ...list('Not met:', stands.open.map(askLine)),
    ...list(
      'Met, and how to look again:',
      stands.met.map(
        row =>
          `${row.id} ${short(row.ask.says, 160)} | ${row.with === 'nobody' ? short(row.evidence.again ?? '', 160) : ''}`,
      ),
    ),
    ...list('Taken as done, nobody can look again:', stands.unchecked.map(askLine)),
  ].join('\n')
}
