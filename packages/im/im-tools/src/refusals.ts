import type { Exchange, ImRefusal } from '@omne-harness/im-contract'
import type { CallFailure } from '@omne-harness/tool-contract/provider'
import { notLookedUp, notOpened, unfilled } from './looking.ts'

const closed = (why: string, instead: string | null): CallFailure => ({
  kind: 'closed',
  why,
  instead,
})
const invalid = (at: string, got: string | null, takes: string): CallFailure => ({
  kind: 'invalid',
  problems: [{ at, got, takes }],
})
const LINKED_FIRST = 'tell the user to press 接上 on the IM page and fill in what it asks for'
export const withWhom = ({ with: other, place }: Pick<Exchange, 'with' | 'place'>): string =>
  JSON.stringify(other?.name ?? `#${place.name}`)

const STOPPED: Readonly<Record<NonNullable<Exchange['why']>, string>> = {
  'no-brief': 'the note that lets the assistant answer there is gone',
  unopened: 'no conversation could be opened to answer there',
  removed: 'the assistant was taken out of there',
  'too-many': 'it said too much there in one hour',
  archived: 'the conversation that asked there is archived',
  asked: 'it was told to stop there',
  late: 'it was said while nobody was here, and the user picks what is answered',
}
const stopped = (exchange: Exchange): CallFailure =>
  closed(
    `the talk with ${withWhom(exchange)} was stopped: ${STOPPED[exchange.why ?? 'asked']}`,
    'tell the user: they can hand it back on the IM page once that is no longer so',
  )
const taken = (exchange: Exchange): CallFailure =>
  closed(
    `the user talks with ${withWhom(exchange)} themselves now`,
    'leave it to them: it comes back to you, with what was said, when they hand it back',
  )
const elsewhere = (exchange: Exchange): CallFailure =>
  closed(
    `another conversation of the user is talking with ${withWhom(exchange)} (exchange ${exchange.id})`,
    'tell the user: it goes on in that conversation, or here once it is over there',
  )

/** Every refusal of the register, as what the caller can do about it. */
const DRAFTS_ONLY: Readonly<Record<Extract<ImRefusal, { kind: 'drafts-only' }>['why'], string>> = {
  late: 'this was said while nobody was here to answer, so the user reads the answer first',
  outsiders: 'somebody from outside the company, or whom nobody knows, reads along',
  made: 'something is being made for colleagues in the workspace you answer from, and the user has not read it yet',
  changed:
    'the user changed what they wrote down for this place after you were given it, so they read this first',
}

export function refusalOf(reason: ImRefusal, session: string): CallFailure {
  switch (reason.kind) {
    case 'no-account':
      return { kind: 'needs', why: 'no company IM is linked', first: LINKED_FIRST }
    case 'accounts-collide':
      return closed(
        'two accounts of one IM are switched on, so neither is used',
        'tell the user to switch one of them off on the 资产 page',
      )
    case 'no-such-exchange':
      return invalid('exchange', reason.exchange, 'the id of an exchange; IM read lists yours')
    case 'no-such-target':
      return invalid('to', reason.id, 'an id that IM people gave: a person or a group')
    case 'too-long':
      return invalid('text', null, `at most ${String(reason.max)} characters with what is added`)
    case 'starts-no-talks':
      return closed(
        'this IM lets the assistant answer only, not speak first',
        'tell the user to ask them, and to have them write to the assistant',
      )
    case 'answers-only':
      return closed(
        'this conversation answers one exchange of colleagues, and reaches nobody else',
        'answer there with IM propose',
      )
    case 'drafts-only':
      return closed(DRAFTS_ONLY[reason.why], 'send the same words with IM propose')
    case 'answers-nobody':
      return closed(
        'this conversation answers no colleague now; where it did before, another one does, and the user is told what did not go',
        null,
      )
    case 'platform':
      return {
        kind: 'refused',
        by: 'the IM',
        words: JSON.stringify(reason.reason),
        next: null,
        effect: 'none',
      }
    case 'no-place':
      return closed(
        'the note for this place opens no workspace, so there is nowhere to make it',
        'the user has to see to it themselves: ask them with IM ask',
      )
    case 'does-no-job':
      return closed('this conversation makes nothing for a colleague any more', null)
    case 'not-opened':
      return notOpened(reason)
    case 'unfilled':
      return unfilled(reason)
    case 'not-looked-up':
      return notLookedUp(reason)
    case 'barred':
      return barredBy(reason, session)
    case 'not-clear':
      return notClear(reason)
  }
}

/** What was made waits for nobody: it is handed over anew by whoever made it. */
export const notGiven = (reason: ImRefusal, session: string): CallFailure =>
  reason.kind === 'not-clear' && reason.why === 'taken-over'
    ? closed(
        `the user talks with ${withWhom(reason.exchange)} themselves now, so nobody takes it`,
        'tell the user it is done and where it stands: they pass it on themselves, or hand the talk back and have you give it again',
      )
    : refusalOf(reason, session)

function barredBy(
  { why, exchange }: Extract<ImRefusal, { kind: 'barred' }>,
  session: string,
): CallFailure {
  switch (why) {
    case 'taken-over':
      return taken(exchange)
    case 'stopped':
    case 'cause-stands':
      return stopped(exchange)
    case 'elsewhere':
      return exchange.home?.session === session
        ? closed(
            `you are talking with ${withWhom(exchange)} already`,
            `go on there: IM follow with exchange ${exchange.id}`,
          )
        : elsewhere(exchange)
    case 'answers-already':
    case 'no-brief':
      return closed(
        `the assistant is answering ${withWhom(exchange)} in the user's name already`,
        'wait until that is over, or tell the user they can take it over on the IM page',
      )
    case 'words-waiting':
      return {
        kind: 'stale',
        why: `${withWhom(exchange)} said something more`,
        now: 'it comes to this conversation in a moment',
        read: null,
      }
    case 'not-yours':
      return exchange.state === 'over'
        ? closed(`the talk with ${withWhom(exchange)} is over already`, null)
        : elsewhere(exchange)
  }
}

function notClear({ why, exchange }: Extract<ImRefusal, { kind: 'not-clear' }>): CallFailure {
  switch (why) {
    case 'taken-over':
      return taken(exchange)
    case 'stopped':
      return stopped(exchange)
    case 'over':
      return closed(
        `the talk with ${withWhom(exchange)} is over`,
        exchange.home?.kind === 'reply'
          ? 'say nothing more: it goes on here when they come back'
          : 'start again with IM send if there is something new to ask',
      )
    case 'not-yours':
      return elsewhere(exchange)
    case 'new-words':
      return {
        kind: 'stale',
        why: `${withWhom(exchange)} said something after you wrote this, so it was not sent`,
        now: 'what they said comes to this conversation',
        read: null,
      }
    case 'too-many':
      return closed(
        `too much was said to ${withWhom(exchange)} in one hour, so it was stopped`,
        'tell the user what is still to be said',
      )
  }
}
