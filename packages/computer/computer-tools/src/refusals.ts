import type { Absence, AppIdentity, Permission, Refusal } from '@omne-harness/computer-contract'
import { callFailureText, given, type CallFailure } from '@omne-harness/tool-contract/provider'

const quote = (text: string) => JSON.stringify(text)

const PERMISSION_WORDS: Readonly<Record<Permission, string>> = {
  accessibility: 'Accessibility',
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
    kind: 'fault',
    what: 'the list of applications to keep out of cannot be read, and nothing is looked at without it',
    effect: 'none',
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
export type Asked = Readonly<{ app?: unknown; kind?: unknown; window?: unknown }>
const wrong = (asked: Asked, at: keyof Asked, takes: string): CallFailure => ({
  kind: 'invalid',
  problems: [{ at, got: asked[at] === undefined ? null : given(asked[at]), takes }],
})

const appLine = ({ name, key, class: kind }: AppIdentity) =>
  `app=${quote(key)} (${quote(name)}, kind=${kind})`

export const missingWords = (missing: readonly Permission[]): string =>
  `the system has not given omne ${missing.map(each => PERMISSION_WORDS[each]).join(' and ')} yet`

const LIMITED = {
  product: ['a rule of the product', 'Nothing changes that: take another way'],
  assembly: ['this installation', 'Whoever runs it can change that: take another way until then'],
  tenant: ['a setting', 'The person can change it: take another way until they do'],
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
      `several applications have this name; give ${apps.map(appLine).join(' or ')}`,
    ),
  'many-windows': ({ windows }, asked) =>
    wrong(
      asked,
      'window',
      `the application has several; give ${windows.map(({ window, title, width, height }) => `${window} (${quote(title)}, ${String(width)}x${String(height)})`).join(' or ')}`,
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
  'not-running-and-not-started': () => ({
    kind: 'needs',
    why: 'it is not running, and applications of this sort are looked at only while the person has them open',
    first: 'ask the person to open it',
  }),
  'person-here': () => ({
    kind: 'busy',
    why: 'the person is at work, and it might come to the front when it starts. Do something else meanwhile',
    again: 'later',
  }),
  'no-window': () => ({
    kind: 'needs',
    why: 'the application shows no window now',
    first: 'ask the person to open one of its windows',
  }),
  'not-on-screen': () => ({
    kind: 'needs',
    why: 'the window cannot be seen now: it is minimized or on another desktop',
    first: 'ask the person to bring it up',
  }),
  'not-answering': () => ({
    kind: 'busy',
    why: 'the application does not answer now; its windows and references are as they were. When it ends so a second time, take another way',
    again: 'later',
  }),
  'passwords-unsure': () => ({
    kind: 'busy',
    why: 'where the password fields in this window are could not be told in time, so no picture of it is given. Computer read gives its text now; a picture can be had once it has finished loading',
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
  away: ({ because }) => ABSENT[because],
}

export function failureOf(refusal: Refusal, asked: Asked): CallFailure {
  const failure = FAILURES[refusal.why] as (refusal: Refusal, asked: Asked) => CallFailure
  return failure(refusal, asked)
}

/** The same words for a call answered before it was made. */
export const refusalText = (command: string, refusal: Refusal, asked: Asked): string =>
  callFailureText(`Computer ${command}`, failureOf(refusal, asked))
