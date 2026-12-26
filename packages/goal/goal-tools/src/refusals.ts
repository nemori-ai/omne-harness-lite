import type { CardRefusal, GoalRefusal, Refusal } from '@omne-harness/goal-contract'
import type { CallFailure, CallProblem } from '@omne-harness/tool-contract/provider'
import type { GoalCommandName } from './protocol.ts'

type Issues = Extract<GoalRefusal, { kind: 'invalid' }>['issues']

const NO_GOAL: CallFailure = {
  kind: 'needs',
  why: 'this session has no goal in progress or paused',
  first: 'propose one with Goal propose',
}
const NOTHING_TO_CHANGE: CallFailure = {
  kind: 'closed',
  why: 'this session has no goal in progress or paused, so there is nothing to change',
  instead: 'propose a new one: give body in place of changes',
}

const STATE: Readonly<Record<Exclude<Refusal, 'no-live-goal'>, CallFailure>> = {
  'goal-in-progress': {
    kind: 'closed',
    why: 'this session already has a goal that is not settled',
    instead: 'propose changes to it; Goal show gives its entries',
  },
  'nobody-attends': {
    kind: 'closed',
    why: 'nobody attends this session, so its goal is not changed here',
    instead: 'go on with the work as it was given',
  },
  attended: {
    kind: 'denied',
    why: 'a person attends this session and decides that',
    change: null,
  },
  'not-its-cause': {
    kind: 'closed',
    why: 'the goal is not paused by that exit',
    instead: 'see where it stands with Goal show',
  },
}

const CARD: Readonly<Record<CardRefusal, CallFailure>> = {
  'not-a-member': {
    kind: 'denied',
    why: 'the card was not answered by a member of this session',
    change: null,
  },
  'not-confirmed': {
    kind: 'denied',
    why: 'the card was not answered with the confirm option',
    change: null,
  },
  'already-used': {
    kind: 'stale',
    why: 'the card already wrote its revision',
    now: null,
    read: 'Goal show',
  },
  'stale-base': {
    kind: 'stale',
    why: 'the goal changed after this card was drafted, so what the person confirmed was not set',
    now: null,
    read: 'Goal show',
  },
  'content-differs': {
    kind: 'closed',
    why: 'the card showed another body than this proposal',
    instead: 'propose again',
  },
}

function invalid(issues: Issues): CallFailure {
  const [first = { at: 'the arguments', got: null, takes: 'they do not stand' }, ...rest] =
    issues.map(({ entry, field, problem }): CallProblem => ({
      at: entry === null ? field : `${entry}.${field}`,
      got: null,
      takes: problem,
    }))
  return { kind: 'invalid', problems: [first, ...rest] }
}

const examines = (command: GoalCommandName) => command === 'brief' || command === 'submit'

/** Every refusal of the domain, as what the caller can do about it. */
export function refusalOf(command: GoalCommandName, reason: GoalRefusal): CallFailure {
  switch (reason.kind) {
    case 'invalid':
      return invalid(reason.issues)
    case 'state':
      if (reason.reason !== 'no-live-goal') return STATE[reason.reason]
      return command === 'propose' ? NOTHING_TO_CHANGE : NO_GOAL
    case 'card':
      return CARD[reason.reason]
    case 'differs':
      return {
        kind: 'closed',
        why: 'this batch was already handed in with other readings, and a batch is handed in once',
        instead: 'read Goal brief, which shows the batch that is out now, if there is one',
      }
    case 'denied':
      return {
        kind: 'denied',
        why: examines(command)
          ? 'brief and submit are for the session that examines for a goal; this one examines for none, or no batch is out'
          : 'this session may not do that; one that examines for a goal has only brief and submit',
        change: null,
      }
    case 'another-goal':
      return {
        kind: 'stale',
        why: 'the goal was replaced by another one meanwhile',
        now: null,
        read: 'Goal show',
      }
    case 'no-such-card':
      return {
        kind: 'closed',
        why: 'the card of this call is not there any more, so nothing was set',
        instead: 'propose again',
      }
    case 'continued':
      return {
        kind: 'closed',
        why: `the work of this session was handed on, and its goal went with it to session ${reason.session}`,
        instead: 'answer the person here without a goal; the work goes on there',
      }
    case 'no-such-session':
      return {
        kind: 'fault',
        what: 'the goal services do not know the session of this call',
        effect: 'none',
      }
  }
}
