import { given, type CallFailure } from '@omne-harness/tool-contract/provider'
import type { CopiesAnswer, CopiesAsked, CopiesRefusal } from './port.ts'

const STATUS = 'IsolatedCopies status'
type Told = (asked: CopiesAsked, detail: string) => CallFailure

const wrong =
  (at: 'copy' | 'landing' | 'to', takes: string): Told =>
  ({ params }) => {
    const value: unknown = Reflect.get(params, at)
    return {
      kind: 'invalid',
      problems: [{ at, got: value === undefined ? null : given(value), takes }],
    }
  }
const closed =
  (why: string, instead: string | null): Told =>
  () => ({ kind: 'closed', why, instead })
const later =
  (why: string): Told =>
  () => ({ kind: 'busy', why, again: 'later' })

const REFUSALS: Readonly<Record<CopiesRefusal, Told>> = {
  'no-copy-here': closed(
    'you work in no copy of your own, so what you write is in the workspace already and nothing lands at the end of your round',
    null,
  ),
  'no-such-copy': wrong(
    'copy',
    `you have no such copy, and no work you dispatched has; ${STATUS} lists them`,
  ),
  'no-such-landing': wrong('landing', `no such landing is known here; ${STATUS} lists yours`),
  'landing-of-others': closed(
    'that was landed by work that is neither yours nor dispatched by you',
    'tell the person, who can undo it',
  ),
  going: later('it is being taken out, or brought in, right now'),
  entangled: closed(
    'later changes hang together with it, so it is to be taken out by hand',
    'read where with IsolatedCopies show, and change those places yourself',
  ),
  'kept-no-more': closed(
    'what it changed is kept no more',
    'change by hand what is to be different',
  ),
  'being-written': later('what is in it is being written into the source'),
  'partly-in-source': closed(
    'a part of it is in the source already',
    'undo that landing first, or end your round so that the rest lands',
  ),
  landing: later('the copy is landing'),
  'not-built': closed('that copy was never made', null),
  expired: closed('it was closed too long ago, and is kept no more', null),
  'source-gone': closed('the workspace it was copied from is not there any more', null),
  closed: closed('the copy is closed', 'IsolatedCopies bring_back opens it again'),
  'too-many': (_asked, detail) => ({
    kind: 'needs',
    why: `as many copies are open as may be (${detail})`,
    first: 'IsolatedCopies discard one that nobody needs',
  }),
  'no-room': (_asked, detail) => ({
    kind: 'needs',
    why: `the disk has too little room: ${detail} more is needed`,
    first: 'free some, or tell the person',
  }),
  'never-went-back': wrong('to', 'the copy never went back, so there is no last; give a step'),
  'no-such-step': wrong('to', 'one of the steps IsolatedCopies show gives for this copy'),
  conflict: closed('this call already asked for something else', 'make a new call'),
}

const NAMES: Readonly<Record<CopiesAsked['command'], string>> = {
  status: 'the copies were read',
  show: 'it was read',
  put_off: 'the landing was put off',
  land_unchecked: 'it was noted that this lands unchecked',
  undo: 'the landing was undone',
  redo: 'the landing was brought in again',
  go_back: 'the copy went back',
  discard: 'the copy was discarded',
  bring_back: 'the copy was brought back',
}

export function failureOf(
  asked: CopiesAsked,
  answer: Exclude<CopiesAnswer, { kind: 'done' }>,
): CallFailure {
  switch (answer.kind) {
    case 'refused':
      return REFUSALS[answer.reason](asked, answer.detail ?? '')
    case 'not-permitted':
      return { kind: 'denied', why: 'this session may not do that with copies', change: null }
    case 'unavailable':
      return { kind: 'fault', what: 'the copies cannot be read or changed now', effect: 'none' }
    case 'unknown':
      return { kind: 'unknown', what: NAMES[asked.command], look: STATUS }
  }
}
