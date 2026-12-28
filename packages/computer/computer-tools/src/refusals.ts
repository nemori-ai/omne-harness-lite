import type {
  Absence,
  Answer,
  AppIdentity,
  Permission,
  Refusal,
  WindowInfo,
} from '@omne-harness/computer-contract'
import type { FacilityResult } from '@omne-harness/execution-environment-contract'
import { callFailureText, given, type CallFailure } from '@omne-harness/tool-contract/provider'
import { externalData } from '@omne-harness/tool-definitions/authoring'
import { quote } from './act-report.ts'

const PERMISSION_WORDS: Readonly<Record<Permission, string>> = {
  accessibility: 'System & App Protection Override (Accessibility before macOS 27)',
  'screen-recording': 'Screen Recording',
}

const ABSENT: Readonly<Record<Absence, CallFailure>> = {
  locked: {
    kind: 'needs',
    why: 'the screen is locked',
    first: 'go on with what needs no desktop, until the person has unlocked it',
  },
  'another-user': {
    kind: 'needs',
    why: 'another login user is using the screen',
    first: 'go on with what needs no desktop, until the person is back at it',
  },
  'another-server': {
    kind: 'needs',
    why: 'another server of this login user already uses the desktop',
    first: 'tell the person, who can stop the other one',
  },
  'another-tenant': {
    kind: 'denied',
    why: 'the desktop of this machine is not given to this tenant',
    change: 'Whoever runs this server sets whose it is: go on without the desktop',
  },
  'list-unread': {
    kind: 'busy',
    why: 'the list of applications to keep out of cannot be read now, and nothing is looked at without it',
    again: 'later',
  },
  helper: {
    kind: 'fault',
    what: 'the program that looks at the desktop does not answer',
    effect: 'none',
  },
  unsupported: {
    kind: 'closed',
    why: 'the desktop of this system cannot be looked at yet',
    instead: 'go on without it',
  },
}

/** What the call gave, so that a refusal names the value it is about. */
export type Asked = Readonly<{
  app?: unknown
  kind?: unknown
  window?: unknown
  file?: unknown
  steps?: unknown
}>
const wrong = (asked: Asked, at: keyof Asked, takes: string): CallFailure => ({
  kind: 'invalid',
  problems: [{ at, got: asked[at] === undefined ? null : given(asked[at]), takes }],
})

const BUSY: Readonly<Record<Extract<Refusal, { why: 'busy' }>['with'], CallFailure>> = {
  others: {
    kind: 'busy',
    why: 'other sessions are using this application and their turn did not end in time',
    again: 'later',
  },
  dialog: {
    kind: 'needs',
    why: 'the application waits for an answer to a question that another session brought up, and only that session can answer it',
    first: 'do something else until it is answered',
  },
  keys: {
    kind: 'busy',
    why: 'whether a key is still held down in this application is not known, and nothing is sent to it until that is certain',
    again: 'later',
  },
  record: {
    kind: 'busy',
    why: 'what the person stopped, and whose windows are whose, cannot be read or written down now',
    again: 'later',
  },
}

const appLine = ({ name, key, class: kind }: AppIdentity) =>
  `- app=${quote(key)} name=${quote(name)} kind=${kind}`
const windowLine = ({ window, title, width, height }: WindowInfo) =>
  `- window=${window} ${quote(title)} ${String(width)}x${String(height)}`
/** What applications call themselves and their windows is their own words. */
const oneOf = (lines: readonly string[]) => externalData(lines.join('\n'))

export const missingWords = (missing: readonly Permission[]): string =>
  `the system has not given omne ${missing.map(each => PERMISSION_WORDS[each]).join(' and ')} yet`

const ONLY_LOOKED_AT = (liftable: boolean) =>
  liftable
    ? 'this application is for money, so it can only be looked at'
    : 'this application can be looked at and not used'
const LIFTED =
  'The person can allow more in the settings of omne, at the applications you keep out of: tell them what is to be done there'
const LIMITED = {
  product: ['a rule of the product', 'Nothing changes that: take another way'],
  assembly: ['this installation', 'Whoever runs it can change that: take another way until then'],
  tenant: ['a setting', 'The person can change it: take another way until they do'],
} as const

const LOCKED = {
  all: 'everything on this desktop',
  app: 'you in this application',
  window: 'you in this window and locked it',
} as const

type Why<K extends Refusal['why']> = Extract<Refusal, { why: K }>
const FAILURES: {
  readonly [K in Refusal['why']]: (refusal: Why<K>, asked: Asked) => CallFailure
} = {
  'no-such-app': ({ near }, asked) =>
    wrong(
      asked,
      'app',
      `there is no such application${near.length === 0 ? '' : `; near names are ${near.map(quote).join(', ')}`}; Computer apps lists them`,
    ),
  'many-apps': ({ apps }, asked) =>
    wrong(
      asked,
      'app',
      `several applications have this name; give the app of one:\n${oneOf(apps.map(appLine))}`,
    ),
  'many-windows': ({ windows }, asked) =>
    wrong(
      asked,
      'window',
      `the application has several; give one:\n${oneOf(windows.map(windowLine))}`,
    ),
  'other-class': ({ app }, asked) =>
    wrong(asked, 'kind', `${quote(app.name)} is of the kind ${app.class}; give kind=${app.class}`),
  'other-site': ({ site }) => ({
    kind: 'stale',
    why: `the window shows ${site ?? 'a page whose site cannot be told'} now, not the site this was allowed for`,
    now: null,
    read: 'Computer open',
  }),
  'off-limits': ({ by, words }) => ({
    kind: 'refused',
    by: LIMITED[by][0],
    words: words ?? 'this application is never looked at',
    next: LIMITED[by][1],
  }),
  // That the person opens it lets it be looked at, and is of no use to whoever has something to do there.
  'not-running-and-not-started': ({ liftable }) => ({
    kind: 'denied',
    why: `${ONLY_LOOKED_AT(liftable)}, and that while the person has it open: it is not started for you`,
    change: liftable ? LIFTED : 'Ask the person to open it, if it is enough to look at it',
  }),
  'person-here': () => ({
    kind: 'busy',
    why: 'the person is at work, and it might come to the front when it starts or opens something. Do something else meanwhile',
    again: 'later',
  }),
  'no-window': () => ({
    kind: 'needs',
    why: 'the application shows no window now',
    first: 'ask the person to open one of its windows',
  }),
  'not-on-screen': () => ({
    kind: 'needs',
    why: 'there is no picture of the window now: it is minimized, on another desktop, or a panel that its application puts away while nobody works in it',
    first:
      'read its structure and go by the references, which works all the same; only where that has not what you need, ask the person to bring it up',
  }),
  'not-answering': () => ({
    kind: 'busy',
    why: 'the application does not answer now; its windows and references are as they were. When it ends so a second time, take another way',
    again: 'later',
  }),
  'passwords-unsure': () => ({
    kind: 'busy',
    why: 'where the password fields in this window are could not be told in time, so no picture of it is given. Computer read gives its text now; a picture can be had once it has finished loading. One that still gives neither tells nothing of itself: hand it over, for the person sees it',
    again: 'later',
  }),
  closed: (_, asked) =>
    wrong(
      asked,
      'window',
      'this window is gone, or not one of this session; open the application again and give the window it answers',
    ),
  stale: () => ({
    kind: 'stale',
    why: 'a reference given here no longer matches the window',
    now: null,
    read: 'Computer find or Computer read',
  }),
  'needs-permission': ({ missing }) => ({
    kind: 'needs',
    why: missingWords(missing),
    first: 'ask the person to give it in System Settings, under Privacy & Security',
  }),
  'app-withheld': () => ({
    kind: 'needs',
    why: 'the system keeps this application from omne',
    first: 'ask the person to add it in System Settings, under Privacy & Security',
  }),
  held: () => ({
    kind: 'busy',
    why: 'another session is at work in this window, which can still be looked at. Take another window, or do something else until that session lets go of it',
    again: 'later',
  }),
  'too-many-windows': () => ({
    kind: 'needs',
    why: 'this session has as many windows as it may',
    first: 'let go of one with Computer done',
  }),
  busy: ({ with: what }) => BUSY[what],
  'look-first': () => ({
    kind: 'stale',
    why: 'what became of the last steps in this window is not known, or it was out of sight since. Do not do those steps again unseen',
    now: null,
    read: 'Computer find or Computer read',
  }),
  'look-only': ({ liftable }) => ({
    kind: 'denied',
    why: ONLY_LOOKED_AT(liftable),
    change: liftable ? LIFTED : 'Nothing changes that: tell the person what is to be done there',
  }),
  'no-such-file': (_, asked) =>
    wrong(
      asked,
      'file',
      'there is no such file, or it is being changed right now; give its whole path, from / on',
    ),
  'runs-when-opened': () => ({
    kind: 'closed',
    why: 'opening this file runs or installs something, or leads on to something else, so no application is handed it',
    instead: 'read it without an application, or leave it to the person',
  }),
  'no-quiet-way': () => ({
    kind: 'closed',
    why: 'this application comes to the front over a file it is handed, so no more are opened in it while it runs',
    instead: 'ask the person to open it, or take another application',
  }),
  'not-tried-by-sight': () => ({
    kind: 'denied',
    why: 'the last step in this window was refused by one way only, and you have not tried it by sight yet',
    change:
      'Take a shot, click it by its place [x, y] in that picture, press or fill there, and look what came of it. Where it is something only the person can do, such as a password or a check that a human is there, call Computer handoff again: it goes through then',
  }),
  'cut-off': () => ({
    kind: 'reported',
    text: 'Computer was stopped before it began. Nothing was done.',
  }),
  locked: ({ what }) => ({
    kind: 'denied',
    why: `the person stopped ${LOCKED[what]}, and only they can take that off`,
    change:
      'Do not try again and do not work around it: go on with something else, or say what is left and stop',
  }),
  'with-person': ({ window }) => ({
    kind: 'needs',
    why: 'the person has this window now, and nothing works on it, not even looking, until they give it back',
    first:
      window === null
        ? 'go on with something else, and say in the end that this is left'
        : `call Computer handoff on window=${window} to wait for them; or go on with something else, and say in the end that this is left`,
  }),
  away: ({ because }) => ABSENT[because],
}

type Did = NonNullable<Extract<Answer<never>, { kind: 'refused' }>['did']>
const DID: Readonly<Record<Did, string>> = {
  started: 'The application was started all the same and runs now; open it again to go on.',
  'handed-file':
    'The file was opened in it all the same: do not open it again. To go on, open the application without file.',
}
function whyOf(failure: CallFailure): string {
  switch (failure.kind) {
    case 'invalid':
      return failure.problems[0].takes
    case 'refused':
      return failure.words
    case 'fault':
      return failure.what
    default:
      return 'why' in failure ? failure.why : 'it was told to stop'
  }
}
/** What was done before it came to a refusal stands, so the call neither ran nor did nothing. */
export const halfway = (refusal: Refusal, asked: Asked, did: Did): CallFailure => ({
  kind: 'reported',
  text: `Computer open was stopped on the way: ${whyOf(failureOf(refusal, asked))}. ${DID[did]}`,
})

export function failureOf(refusal: Refusal, asked: Asked): CallFailure {
  const failure = FAILURES[refusal.why] as (refusal: Refusal, asked: Asked) => CallFailure
  return failure(refusal, asked)
}

/** The same words for a call answered before it was made. */
export const refusalText = (command: string, refusal: Refusal, asked: Asked): string =>
  callFailureText(`Computer ${command}`, failureOf(refusal, asked))

/** An answer that never came: a look changes nothing, opening may have started the application, letting go twice is letting go once. */
const UNANSWERED: Readonly<Record<string, CallFailure>> = {
  open: { kind: 'unknown', what: 'the application was opened', look: 'Computer apps' },
  act: { kind: 'unknown', what: 'the steps were done', look: 'Computer find or Computer read' },
  done: { kind: 'resend', what: 'the windows were let go of' },
  handoff: {
    kind: 'unknown',
    what: 'the window was given to the person',
    look: 'Computer find or Computer read',
  },
}
const NO_ANSWER: CallFailure = { kind: 'fault', what: 'no answer came', effect: 'none' }
const NOT_NOW: CallFailure = {
  kind: 'fault',
  what: 'the desktop cannot be reached now',
  effect: 'none',
}

export type Undone = Readonly<{ failure: CallFailure; missing: readonly Permission[] }>
export type Settled<T> = Readonly<{ value: T }> | Undone
export function settledOf<T>(
  command: string,
  args: Asked,
  answer: FacilityResult<Answer<T>>,
): Settled<T> {
  if (answer.kind === 'unknown') return { failure: UNANSWERED[command] ?? NO_ANSWER, missing: [] }
  if (answer.kind === 'rejected') return { failure: NOT_NOW, missing: [] }
  if (answer.value.kind === 'given') return { value: answer.value.value }
  const { refusal, did } = answer.value
  const missing = refusal.why === 'needs-permission' ? refusal.missing : []
  const failure = did === undefined ? failureOf(refusal, args) : halfway(refusal, args, did)
  return { failure, missing }
}
