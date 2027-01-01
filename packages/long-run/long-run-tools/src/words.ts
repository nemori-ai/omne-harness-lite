import {
  askIdOf,
  askLine,
  hintOf,
  itemLine,
  short,
  standsOf,
  withAgent,
  wordsText,
  type Ask,
  type AskId,
  type Done,
  type Row,
  type Shown,
  type Stands,
} from '@omne-harness/long-run-contract'
import type { ArgumentsOf, LongRunCommandName } from './protocol.ts'

export const longRunDescription = [
  'Keeps what a person asked for when one conversation carries work for hours, days or weeks: each thing they asked, what became of each word they said since, and what shows it is done. It survives compactions and new sessions.',
  'It needs a book, and the person decides whether this conversation has one. When they bring work that will take many hours, days or weeks, make `open` your first call, before you look around: it asks them and waits for the answer, and they are likely still there. Do not open one for a question or for work that ends in this sitting. Once open it stays open, and a turn does not end while something is still in your hands.',
].join('\n')

export const longRunSummaries: Readonly<Record<LongRunCommandName, string>> = {
  help: 'How to use it, or one command.',
  show: 'What is asked, what is still open, and how to look again at what is done. asks: ["R1"], those in full. words: ["W1"], what they said, in full.',
  open: 'Ask the person for a book. asks: ["…"], what they asked for and nothing you add, each one thing they could call right or wrong on its own. How you will go about it is no ask. rules: ["…"], what they want kept to each time in all the work to come; a limit on one thing is part of that ask.',
  record:
    'Say what the person\'s words (W) and the changes others made (C) became. words: "new" for all without an outcome that came since the book was opened, or ["W2"]; what was said before that has to be named, once you read it with show. asks: ["…"], new ones that can be done and are then over. rules: ["…"], what is to be kept to each time in all the work to come ("whenever", "always", "never", "from now on", "the same for the rest"): it stays in front of you and is never done. A limit on the one thing in hand, such as not to write yet, is part of that ask and no rule. changes: [{ask, says, looser?}], the whole ask as their words now have it, looser: true when it asks for less than their words do; to come back to what they said is not looser. How far you are is not a change. drops: ["R2"], no longer wanted. reopens: [{ask, why}], they say it is not right. answers: ["R3"], they answered it here. A file others changed: a new ask that all you made from it so far agrees with it as it is now, not only what you make next. aside: why there is nothing to do. next: [{ask, says}], where to go on and what did not work, for whoever takes over. A looser wording and a drop ask the person first, unless the ask went against what they said.',
  done: 'Say asks are met: [{ask, saw, again, calls}]. saw: what you see in the result now, not what you did. again: how anyone can look again, or null when nobody can. calls: the ids of the calls you looked with, from recent tool calls.',
  wait: 'For an ask that nothing you do can move on now. for: {"person": {question, options: ["…"], ifNoAnswer}} when only they can settle it: they get a card, you go on with other work, and the answer comes to you; ifNoAnswer: what you will then do. {"until": "<ISO time>"} when it has to wait for a time, {"event": "…"} for something outside, null to take it back.',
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
  const all = [...stands.open, ...stands.rules, ...stands.met, ...stands.unchecked].map(
    ({ id }) => id,
  )
  return [
    recalled
      ? 'It is open already, as it stands.'
      : `Open. ${all.join(', ')} stand as you wrote them; ${LIFTED[lifted ?? 'unknown']}.`,
    openLine(stands),
  ].join('\n')
}

function touchedLine(ask: Ask): string {
  const id = askIdOf(ask.no)
  const { standing } = ask
  if (standing.kind === 'dropped') return `${id} is dropped.`
  if (ask.holds === true && standing.kind === 'open')
    return `${id} holds from now on: ${short(ask.says, 160)}`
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

const WORD_SHOWN = 6_000
/** What was just written down and what they said against it, word for word. It is theirs to weigh: the write stands. */
function againstText({ against = [] }: Done): readonly string[] {
  if (against.length === 0) return []
  const words = [...new Map(against.map(({ word, says }) => [word, says]))]
  const asks = [...new Set(against.map(({ ask }) => ask))].join(', ')
  const [{ ask, word } = { ask: '', word: '' }] = against
  return [
    `Before you go on, hold ${asks} against what they said:`,
    ...words.map(([word, says]) => {
      const signs = [...says]
      return signs.length <= WORD_SHOWN
        ? `${word}: ${says}`
        : `${word}: ${signs.slice(0, WORD_SHOWN).join('')}\n(${String(signs.length - WORD_SHOWN)} more characters are left out)`
    }),
    `Which of their words asks for ${asks} now, for this piece of work? How they set out one piece of work holds for the next of the same kind until they change it, and a go-ahead for one is none for the next. If none does, change ${asks} back to what they did ask and do only that; nobody has to be asked: LongRun {"command":"record","intent":"keep to what they said","params":{"words":["${word}"],"changes":[{"ask":"${ask}","says":"…"}]}}. If one does, name it and go on.`,
  ]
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
        `Before, ${askIdOf(ask.no)} said "${short(ask.was ?? '', 160)}". Look again at what was written for that, and change ${askIdOf(ask.no)} again if some of it is still wanted: it asks only what it says now.`,
    ),
    openLine(standsOf(book, now)),
    ...againstText(done),
  ]
    .filter(line => line !== '')
    .join('\n')
}

/** A note of what is next moves nothing: an agent that wrote it to wait reads that nobody was asked. */
export function notedText({ book }: Done, noted: readonly AskId[], now: string): string {
  const mine = withAgent(standsOf(book, now)).map(({ id }) => id)
  const still = noted.filter(id => mine.includes(id))
  return still.length === 0
    ? ''
    : `Noted. ${still.join(', ')} ${still.length === 1 ? 'is' : 'are'} still with you: nobody was asked and nothing is waited for. If you cannot move it on now, hand it over with LongRun wait.`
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
  { asks: only, words }: ArgumentsOf<'show'>['params'],
): string {
  const stands = standsOf(book, now)
  const hint = [hintOf(book, stands) ?? ''].filter(line => line !== '')
  const said = words === undefined ? [] : [wordsText(book, quotes, words), ...hint]
  if (words !== undefined && only === undefined) return said.join('\n\n')
  const all = [...stands.open, ...stands.rules, ...stands.met, ...stands.unchecked]
  if (only !== undefined) {
    const missing = only.filter(id => !all.some(row => row.id === id))
    const none = missing.length === 0 ? [] : [`Not in the book: ${missing.join(', ')}.`]
    return [...all.filter(row => only.includes(row.id)).map(fullText), ...none, ...said].join('\n')
  }
  const list = (title: string, lines: readonly string[]) =>
    lines.length === 0 ? [] : [title, ...lines.map(line => `  ${line}`)]
  return [
    openLine(stands),
    ...list(
      'Without an outcome:',
      stands.items.map(each => itemLine(each, quotes)),
    ),
    ...list('Holds for all the work:', stands.rules.map(askLine)),
    ...list('Not met:', stands.open.map(askLine)),
    ...list(
      'Met, and how to look again:',
      stands.met.map(
        row =>
          `${row.id} ${short(row.ask.says, 160)} | ${row.with === 'nobody' ? short(row.evidence.again ?? '', 160) : ''}`,
      ),
    ),
    ...list('Taken as done, nobody can look again:', stands.unchecked.map(askLine)),
    ...hint,
  ]
    .filter(line => line !== '')
    .join('\n')
}
