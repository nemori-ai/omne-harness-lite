import {
  limitOf,
  type Absence,
  type Answer,
  type AppIdentity,
  type Permission,
  type Refusal,
  type WindowInfo,
} from '@omne-harness/computer-contract'
import type { FacilityResult } from '@omne-harness/execution-environment-contract'
import { externalData } from '@omne-harness/tool-definitions/authoring'
import { quote } from './act-report.ts'

export const PERMISSION_WORDS: Readonly<Record<Permission, string>> = {
  accessibility: 'Accessibility',
  'screen-recording': 'Screen Recording',
}

const ABSENT: Readonly<Record<Absence, string>> = {
  locked: 'the screen is locked',
  'another-user': 'another login user is using the screen',
  'another-server': 'another server of this login user already uses the desktop',
  'another-tenant':
    'the desktop of this machine is not given to this tenant; whoever runs this server sets whose it is',
  'list-unread':
    'the list of applications you must keep out of cannot be read now, and nothing is looked at without it; try again in a little while',
  helper: 'the program that looks at the desktop does not answer',
  unsupported: 'this system is not supported yet',
}

const BUSY: Readonly<Record<Extract<Refusal, { why: 'busy' }>['with'], string>> = {
  others:
    'other sessions are using this application and their turn did not end in time; nothing was done. Try again later',
  dialog:
    'the application waits for an answer to a question that another session brought up; only that session can answer it',
  keys: 'whether a key is still held down in this application is not known; nothing is sent to it until that is certain',
  record:
    'what the person stopped, and whose windows are whose, cannot be read or written down now, so nothing was done; try again in a little while',
}

const appLine = ({ name, key, class: kind }: AppIdentity) =>
  `- app=${quote(key)} name=${quote(name)} kind=${kind}`

const windowLine = ({ window, title, width, height }: WindowInfo) =>
  `- window=${window} ${quote(title)} ${String(width)}x${String(height)}`

function told(refusal: Refusal): string {
  switch (refusal.why) {
    case 'no-such-app':
      return `there is no such application${refusal.near.length === 0 ? '' : `; near names: ${refusal.near.map(quote).join(', ')}`}; apps lists them`
    case 'many-apps':
      return `several applications have this name; name one by its app:\n${externalData(refusal.apps.map(appLine).join('\n'))}`
    case 'many-windows':
      return `it has several windows; open one with window:\n${externalData(refusal.windows.map(windowLine).join('\n'))}`
    case 'other-class':
      return `${quote(refusal.app.name)} is of the kind ${refusal.app.class}; call again with kind=${refusal.app.class}`
    case 'other-site':
      return `the window shows ${refusal.site ?? 'a page whose site cannot be told'} now, not the site this was allowed for; open it again`
    case 'off-limits':
      return refusal.words ?? 'this application is never looked at'
    case 'not-running-and-not-started':
      return 'it is not running, and applications of this sort are looked at only while the person has them open'
    case 'person-here':
      return 'the person is at work, and it might come to the front when it starts or opens something; nothing was started. Do something else first'
    case 'no-window':
      return 'it shows no window now'
    case 'not-on-screen':
      return 'the window cannot be seen now: it is minimized or on another desktop'
    case 'not-answering':
      return 'the application does not answer now; its windows are as they were. Wait a little and try again with the same references'
    case 'passwords-unsure':
      return 'where the password fields in this window are could not be told in time, so no picture of it is given; read it instead, or try again once it has finished loading'
    case 'closed':
      return 'this window is gone, or not one of this session; open the application again'
    case 'stale':
      return 'this no longer matches the window; look again with find or read'
    case 'needs-permission':
      return `the system has not given omne ${refusal.missing.map(each => PERMISSION_WORDS[each]).join(' and ')} yet`
    case 'app-withheld':
      return 'the system keeps this application from omne; the person can add it in System Settings, under Privacy & Security'
    case 'held':
      return 'another session is at work in this window; it can be looked at, and used again once that session lets go of it. Take another window, or do something else first'
    case 'too-many-windows':
      return 'this session has as many windows as it may; let go of one with done'
    case 'busy':
      return BUSY[refusal.with]
    case 'look-first':
      return 'what became of the last steps in this window is not known, or it was out of sight since; look at it with find or read, then go on from what is there. Do not do those steps again unseen'
    case 'look-only':
      return refusal.liftable
        ? 'this application is for money, so it can only be looked at until the person allows more in the settings of omne, at the applications you keep out of; tell them what is to be done there'
        : 'this application can be looked at and not used; tell the person what is to be done there'
    case 'no-such-file':
      return 'there is no such file, or it is being changed right now; give its whole path, from / on'
    case 'runs-when-opened':
      return 'opening this file runs or installs something, or leads on to something else, so it is not opened in any application like this. Read it without an application, or leave it to the person'
    case 'no-quiet-way':
      return 'this application comes to the front over a file it is handed, so no more are opened in it while it runs; ask the person to open it, or take another application'
    case 'cut-off':
      return 'it was stopped before it began; nothing was done'
    case 'locked':
      return `the person stopped ${LOCKED[refusal.what]}. Only they can take that off: do not try again and do not work around it. Go on with something else, or say what is left and stop`
    case 'with-person':
      return 'the person has this window now. Nothing works on it, not even looking, until they give it back, and you are told then. Go on with something else, or call handoff on it to wait for them'
    case 'away':
      return ABSENT[refusal.because]
  }
}

const LOCKED = {
  all: 'everything on this desktop',
  app: 'you in this application',
  window: 'you in this window and locked it',
} as const

const LIMITED: Readonly<Record<string, string>> = {
  product: 'a rule of the product',
  assembly: 'this installation',
  tenant: 'a setting',
  system: 'the system',
  person: 'the person at the machine',
}

type Did = NonNullable<Extract<Answer<never>, { kind: 'refused' }>['did']>
const DID: Readonly<Record<Did, string>> = {
  started: 'The application was started all the same and runs now; open it again to go on.',
  'handed-file':
    'The file was opened in it all the same: do not open it again. To go on, open the application without file.',
}
/** One line for a call that was not done: why, who keeps it from being done, and whether that can change. `did`: what was
 * done before it came to this. */
export function refusalText(refusal: Refusal, subject: string, did?: Did): string {
  const { by, changeable } = limitOf(refusal)
  const limit =
    by === 'nobody'
      ? ''
      : ` limited-by=${quote(LIMITED[by]!)} can-change=${changeable ? 'yes' : 'no'}`
  if (did === undefined)
    return `rejected reason=${refusal.why}${limit} ${subject}: ${told(refusal)}`
  const why = refusal.why === 'cut-off' ? 'it was stopped on the way' : told(refusal)
  return `stopped reason=${refusal.why}${limit} ${subject}: ${why}\n${DID[did]}`
}

/** What a call that was not done is told; undefined when it was done. */
export function undone<T>(
  answer: FacilityResult<Answer<T>>,
  subject: string,
  unknown = 'no answer came; list the applications to see how things stand before opening again',
): string | undefined {
  if (answer.kind === 'done')
    return answer.value.kind === 'refused'
      ? refusalText(answer.value.refusal, subject, answer.value.did)
      : undefined
  if (answer.kind === 'rejected')
    return `rejected reason=${answer.reason} ${subject}: the desktop cannot be reached now`
  return `unknown ${subject}: ${unknown}`
}
