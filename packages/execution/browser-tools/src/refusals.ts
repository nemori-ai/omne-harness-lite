import type { StepRefusal, TabHold } from '@omne-harness/browser-contract'
import type { FacilityReason, FacilityResult } from '@omne-harness/execution-environment-contract'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { given, type CallFailure } from '@omne-harness/tool-contract/provider'

export type NotDone = Exclude<FacilityResult<unknown>, { kind: 'done' }>
/** The command that was called and what it was given: a refusal says which value it is about. */
export type Called = Readonly<{ command: string; fields: ReadonlyMap<string, JsonValue> }>

export function wrong({ fields }: Called, at: string, takes: string): CallFailure {
  const value = fields.get(at)
  const got = value === undefined ? null : given(JSON.parse(writeJsonText(value)))
  return { kind: 'invalid', problems: [{ at, got, takes }] }
}

const broke = (what: string): CallFailure => ({ kind: 'fault', what, effect: 'none' })

/** Which of the values the browser could not take; what the tool itself set is no fault of the call. */
function mistaken(called: Called): CallFailure {
  switch (called.command) {
    case 'open':
      return wrong(called, 'url', 'an address that begins with http:// or https://')
    case 'find':
      return wrong(called, 'query', 'at least one word of the name to look for')
    case 'read':
      return called.fields.has('cursor')
        ? wrong(called, 'cursor', 'one that a read gave, copied whole; leave it out to begin anew')
        : wrong(called, 'limit', 'a whole number of characters, 1 or more')
    default:
      return broke('the browser did not take what this tool sent it')
  }
}

const notFound = (called: Called): CallFailure =>
  called.fields.has('scope')
    ? {
        kind: 'stale',
        why: 'the tab or the element given as scope is not there now',
        now: null,
        read: 'Browser find, or with Browser tabs when the tab is gone',
      }
    : wrong(
        called,
        called.fields.has('close') ? 'close' : 'tab',
        'not a tab of this session now; Browser tabs lists them',
      )

const newTab = ({ command, fields }: Called) => command === 'open' && !fields.has('tab')

type Reasoned = (called: Called) => CallFailure
const REASONS: Readonly<Partial<Record<FacilityReason, Reasoned>>> = {
  notFound,
  invalidInput: mistaken,
  closed: called =>
    newTab(called)
      ? broke('the browser ended while it was starting')
      : {
          kind: 'stale',
          why: 'the browser that had this tab is gone, and the tab with it',
          now: null,
          read: 'Browser open',
        },
  busy: () => ({
    kind: 'busy',
    why: 'other calls of this session wait on this tab already',
    again: 'now',
  }),
  capacity: () => ({
    kind: 'needs',
    why: 'too many tabs or browsers are open',
    first: 'close a tab you are done with, by Browser tabs with close',
  }),
  conflict: () => heldFailure(undefined),
  unavailable: () => broke('the browser is not available on this machine now'),
  notAuthorized: () => ({
    kind: 'denied',
    why: 'this session may not use the browser',
    change: null,
  }),
}

/** A call that only looks changed nothing, whatever became of its answer. */
const CHANGES: Readonly<Record<string, Readonly<{ what: string; look: string }>>> = {
  open: { what: 'the page was opened', look: 'Browser tabs' },
  act: { what: 'the steps ran', look: 'Browser read' },
  signin: { what: 'the sign-in was typed', look: 'Browser read' },
  handoff: { what: 'the tab was given to the person', look: 'Browser tabs' },
}
const CLOSING = { what: 'the tab was closed', look: 'Browser tabs' }

export function refused(called: Called, answer: NotDone): CallFailure {
  if (answer.kind === 'rejected')
    return REASONS[answer.reason]?.(called) ?? broke(`the browser answered only ${answer.reason}`)
  const changed = called.fields.has('close') ? CLOSING : CHANGES[called.command]
  return changed === undefined ? broke('no answer came') : { kind: 'unknown', ...changed }
}

export function heldFailure(hold: TabHold | undefined): CallFailure {
  if (hold?.locked === true)
    return {
      kind: 'denied',
      why: 'the person locked this tab, and nothing works on it until they unlock it',
      change: 'You cannot unlock it: do something else, or say what you need',
    }
  return hold?.holder === 'person' && hold.why === 'person'
    ? {
        kind: 'needs',
        why: 'the person took this tab over',
        first: 'go on with something else until they give it back',
      }
    : {
        kind: 'needs',
        why: 'the person has this tab for a hand-off',
        first: 'go on with something else until they have answered its card',
      }
}

/** Why a step did not get through, and what to do next: the only grounds for a costlier way. */
export const STEP_WHY: Readonly<Record<StepRefusal, string>> = {
  'not-found':
    'why: nothing on the page has this role and name; next: find it by another word, or scroll and look again',
  ambiguous: 'why: more than one element matches; next: act on one of them by its ref',
  stale:
    'why: the page changed after this reference was given; next: find it again and use the new ref',
  obscured: 'why: something covers it; next: click or dismiss the covering ref above first',
  disabled:
    'why: the element is disabled; next: do first what enables it, such as filling a required field',
  unsuitable:
    'why: this element or key does not take this step; next: look at its role with find, and act on one that does',
  'not-appeared': 'why: the text did not appear in time; next: read the page to see what is there',
  moved:
    'why: the page went to another site than this act was allowed for; next: read the page, then send a new act',
  'wrong-destination':
    'why: this secret was given for another site than the one of this field; next: ask the person for it with a form that names this site',
  'no-secret':
    'why: the secret this names cannot be had now; next: ask the person for it with a new form',
  'no-shot':
    'why: no shot to place it by; next: take a whole-page shot, then act on a position in it',
  'off-shot': 'why: the position is outside the last shot; next: pick a pixel inside it',
  stopped:
    'why: the person stopped you here; do not repeat it, and look at the page anew once it is yours again',
}
export const NOT_FOUND_ON_CANVAS =
  'why: not found, the page is mostly canvas; next: shot, then act on a position in it'
