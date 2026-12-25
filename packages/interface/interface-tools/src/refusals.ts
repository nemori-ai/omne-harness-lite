import { given, type CallFailure } from '@omne-harness/tool-contract/provider'
import type { Looked, Nowed } from './port.ts'

export type AppViewCommand = 'look' | 'act' | 'inspect' | 'shot'
/** The command that was called and what it was given: a refusal says which value it is about. */
export type Called = Readonly<{ command: AppViewCommand; params: object }>
type NoPicture = Exclude<Looked, { kind: 'image' }> | Exclude<Nowed, { kind: 'seen' }>
type Cannot = Extract<NoPicture, { kind: 'cannot' }>

export function wrong({ params }: Called, at: string, takes: string): CallFailure {
  const value: unknown = Reflect.get(params, at)
  return {
    kind: 'invalid',
    problems: [{ at, got: value === undefined ? null : given(value), takes }],
  }
}

const NOT_SENT: CallFailure = {
  kind: 'fault',
  what: 'the app cannot be asked now',
  effect: 'none',
}
const TOO_MANY: CallFailure = {
  kind: 'busy',
  why: 'the app is asked for as many pictures as it takes at once',
  again: 'later',
}
const STEPS_UNSETTLED: CallFailure = {
  kind: 'unknown',
  what: 'the steps ran',
  look: 'AppView look',
}

/** Whether the question left here decides what an unanswered act means: its steps may have run. */
const UNANSWERED: Readonly<Record<string, CallFailure>> = {
  unbound: NOT_SENT,
  'holder-away': NOT_SENT,
  'too-many': TOO_MANY,
}
const LOST: Readonly<Record<string, string>> = {
  expired: 'the app did not answer in time',
  'client-left': 'the app was closed before it answered',
}
const unanswered = ({ command }: Called, why: string): CallFailure =>
  UNANSWERED[why] ??
  (command === 'act'
    ? STEPS_UNSETTLED
    : { kind: 'fault', what: LOST[why] ?? 'the app gave no answer', effect: 'none' })

const drawn = (parts: readonly string[] = []) =>
  parts.length === 0 ? 'nothing is drawn' : `drawn are ${parts.join(', ')}`

const pagesNow = ({ pages }: Cannot): string =>
  pages === undefined || pages.length === 0
    ? 'with OmneExtensionPoints among your tools, show shell.pages lists them'
    : `the pages now are ${pages.map(({ id, title }) => `${id} (${title})`).join(', ')}`

const REASONS: Readonly<Record<Cannot['reason'], (called: Called, cannot: Cannot) => CallFailure>> =
  {
    'no-page': (called, cannot) =>
      wrong(called, 'page', `no page has this id; ${pagesNow(cannot)}`),
    'no-skin': called =>
      wrong(called, 'skin', 'the app has no such look on now; leave it out for the built-in look'),
    'bad-mode': called => outOfBounds(called),
    'not-settled': ({ command }) =>
      command === 'act'
        ? STEPS_UNSETTLED
        : {
            kind: 'reported',
            text: `AppView ${command}: the page did not finish drawing in time, so there is nothing to show. The same call may be sent again; when it ends so again, something on the page never finishes drawing.`,
          },
    unsupported: () => ({
      kind: 'closed',
      why: 'the open app cannot do this: it is older than this command, or no window of it is in use',
      instead: 'ask the person to bring the app up, or to update it',
    }),
  }

/** A step that names a control lands in a page drawn inside its part. */
const namesControl = ({ params }: Called): boolean => {
  const steps: unknown = Reflect.get(params, 'steps')
  return Array.isArray(steps) && steps.some((step: object) => 'control' in step)
}

function cannot(called: Called, looked: Cannot): CallFailure {
  const { reason, tryout, parts } = looked
  if (tryout === 'not-yours')
    return {
      kind: 'closed',
      why: 'a step lands on a part that no plugin of this tenant draws, so no step ran',
      instead: 'act on parts of your plugin; the others can only be looked at',
    }
  if (tryout === 'not-drawn' && namesControl(called))
    return wrong(
      called,
      'steps',
      `no page drawn inside the part answers for controls now; ${parts === undefined || parts.length === 0 ? 'no part holds such a page' : `parts that hold such a page are ${parts.join(', ')}`}`,
    )
  if (tryout === 'not-drawn')
    return wrong(called, 'steps', `a part they name is not drawn on this page now; ${drawn(parts)}`)
  return REASONS[reason](called, looked)
}

export const outOfBounds = (called: Called): CallFailure =>
  wrong(
    called,
    Reflect.get(called.params, 'width') === undefined ? 'height' : 'width',
    'width takes 320 to 2560 and height 240 to 2560, whole pixels',
  )

export const stopped = ({ command }: Called): CallFailure => ({
  kind: 'reported',
  text: `AppView ${command} was stopped before it had an answer.`,
})

export function refusalOf(called: Called, looked: NoPicture): CallFailure {
  switch (looked.kind) {
    case 'client-absent':
      return {
        kind: 'needs',
        why: 'no desktop app of this tenant is open',
        first: 'ask the person to open it',
      }
    case 'unavailable':
      return unanswered(called, looked.why)
    case 'cancelled':
      return stopped(called)
    case 'cannot':
      return cannot(called, looked)
  }
}

/** The app drew it and it cannot be handed over: an act has run by then, a look can be asked again. */
export const unkept = ({ command }: Called, why: string): CallFailure =>
  command === 'act'
    ? { kind: 'ungiven', why, read: null }
    : { kind: 'closed', why, instead: 'ask for a smaller picture, or for one part with part' }

export const NOT_SET_UP: CallFailure = {
  kind: 'closed',
  why: 'seeing the app is not set up for this session',
  instead: 'go on without it, and tell the person',
}
