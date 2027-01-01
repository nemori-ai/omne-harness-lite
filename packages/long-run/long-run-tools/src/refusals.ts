import type { LongRunRefusal } from '@omne-harness/long-run-contract'
import type { CallFailure } from '@omne-harness/tool-contract/provider'

const listed = (ids: readonly string[]): string => (ids.length === 0 ? 'none' : ids.join(', '))

/** Every refusal of the domain, as what the caller can do about it. */
export function refusalOf(reason: LongRunRefusal): CallFailure {
  switch (reason.kind) {
    case 'no-such-item':
      return invalid(
        'words',
        reason.item,
        `one of those without an outcome: ${listed(reason.have)}`,
      )
    case 'no-such-ask':
      return invalid('ask', reason.ask, `one in the book: ${listed(reason.have)}`)
    case 'dropped':
      return closed(`${reason.ask} was dropped`, 'write it as a new ask if it is wanted again')
    case 'with-the-person':
      return closed(
        `the person is being asked about ${reason.ask}`,
        'wait for the answer, or take it back first: wait with for null',
      )
    case 'not-asked':
      return closed(
        `nobody was asked about ${reason.ask}`,
        'record the words as a change or as an aside',
      )
    case 'not-waiting':
      return closed(`${reason.ask} waits for nothing: it is with you`, null)
    case 'holds':
      return closed(
        `${reason.ask} holds for all the work: it is never done, and waits for nothing`,
        'keep to it; what has to be put right is an ask of its own, and only the person ends it: record with drops',
      )
    case 'nothing-said':
      return invalid(
        'the arguments',
        null,
        'say what the words became: asks, rules, changes, drops, reopens, answers or aside',
      )
    case 'nobody-said':
      return closed(
        `an ask changes only by what the person said, and no word of theirs is named here for ${listed(reason.asks)}`,
        'say how far the work is in next, what a changed file calls for in asks, or name the word that changed it',
      )
    case 'calls-before':
      return closed(
        `${reason.calls.join(', ')} ran before ${reason.ask} came to say what it says now`,
        'look again now, then say so with the id of that call',
      )
    case 'calls-unknown':
      return invalid(
        'calls',
        reason.calls.join(', '),
        'ids of calls you made in this conversation, from recent tool calls',
      )
    case 'no-call':
      return invalid(
        'calls',
        null,
        `name the call you looked at ${reason.ask} with; when nobody can look again, give again: null`,
      )
    case 'not-open':
      return {
        kind: 'needs',
        why: 'this conversation has no book yet',
        first: 'ask for one with LongRun open',
      }
    case 'archived':
      return closed('this conversation is archived', null)
    case 'nobody-attends':
      return closed(
        'nobody attends this conversation, so there is no one to ask',
        'go on with what you can settle, and say what you left',
      )
    case 'not-a-conversation':
      return closed(
        'this work was handed to you by another agent, and the book is with the conversation it came from',
        'do the work, and report what you saw',
      )
    case 'denied':
      return {
        kind: 'denied',
        why: 'this call does not act for a conversation of this tenant',
        change: null,
      }
  }
}

const closed = (why: string, instead: string | null): CallFailure => ({
  kind: 'closed',
  why,
  instead,
})
const invalid = (at: string, got: string | null, takes: string): CallFailure => ({
  kind: 'invalid',
  problems: [{ at, got, takes }],
})
