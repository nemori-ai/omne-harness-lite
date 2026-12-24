import type { AppIdentity, Refusal } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { refusalText } from '../src/refusals.ts'

const app: AppIdentity = { key: 'key.prefs', name: 'Prefs', class: 'sensitive' }
const away = (because: Extract<Refusal, { why: 'away' }>['because']): Refusal => ({
  why: 'away',
  because,
})
type Case = `${Exclude<Refusal['why'], 'away'>}${'' | ` ${string}`}` | `away ${string}`

/** Every reason with the whole line the model reads. */
const LINES: Readonly<Record<Case, readonly [Refusal, string]>> = {
  'no-such-app': [
    { why: 'no-such-app', near: [] },
    'did not run: one thing to correct. app: there is no such application; Computer apps lists them; you gave "Prefs".',
  ],
  'no-such-app with near names': [
    { why: 'no-such-app', near: ['Notes', 'Note "2"'] },
    'did not run: one thing to correct. app: there is no such application; near names are "Notes", "Note \\"2\\""; Computer apps lists them; you gave "Prefs".',
  ],
  'many-apps': [
    { why: 'many-apps', apps: [app, { ...app, key: 'key.two' }] },
    'did not run: one thing to correct. app: several applications have this name; give app="key.prefs" ("Prefs", kind=sensitive) or app="key.two" ("Prefs", kind=sensitive); you gave "Prefs".',
  ],
  'many-windows': [
    { why: 'many-windows', windows: [{ window: 'w1', title: 'Plan', width: 800, height: 600 }] },
    'did not run: one thing to correct. window: the application has several; give w1 ("Plan", 800x600).',
  ],
  'other-class': [
    { why: 'other-class', app },
    'did not run: one thing to correct. kind: "Prefs" is of the kind sensitive; give kind=sensitive.',
  ],
  'other-site': [
    { why: 'other-site', site: 'b.example' },
    'changed nothing: the window shows b.example now, not the site this was allowed for. Read it again with Computer open, then decide.',
  ],
  'other-site unknown': [
    { why: 'other-site', site: null },
    'changed nothing: the window shows a page whose site cannot be told now, not the site this was allowed for. Read it again with Computer open, then decide.',
  ],
  'off-limits': [
    { why: 'off-limits', by: 'product', words: null },
    'a rule of the product refused it. Its words: this application is never looked at. Nothing changes that: take another way.',
  ],
  'off-limits in the words of the tenant': [
    { why: 'off-limits', by: 'tenant', words: 'Ask first.' },
    'a setting refused it. Its words: Ask first. The person can change it: take another way until they do.',
  ],
  'not-running-and-not-started': [
    { why: 'not-running-and-not-started', by: 'product' },
    'did not run: it is not running, and applications of this sort are looked at only while the person has them open. First ask the person to open it. Then send the same call again.',
  ],
  'person-here': [
    { why: 'person-here' },
    'did not run: the person is at work, and it might come to the front when it starts. Do something else meanwhile. Nothing was done; send the same call again in a minute.',
  ],
  'no-window': [
    { why: 'no-window' },
    'did not run: the application shows no window now. First ask the person to open one of its windows. Then send the same call again.',
  ],
  'not-on-screen': [
    { why: 'not-on-screen' },
    'did not run: the window cannot be seen now: it is minimized or on another desktop. First ask the person to bring it up. Then send the same call again.',
  ],
  'not-answering': [
    { why: 'not-answering' },
    'did not run: the application does not answer now; its windows and references are as they were. When it ends so a second time, take another way. Nothing was done; send the same call again in a minute.',
  ],
  'passwords-unsure': [
    { why: 'passwords-unsure' },
    'did not run: where the password fields in this window are could not be told in time, so no picture of it is given. Computer read gives its text now; a picture can be had once it has finished loading. Nothing was done; send the same call again in a minute.',
  ],
  closed: [
    { why: 'closed' },
    'did not run: one thing to correct. window: this window is gone, or not one of this session; open the application again and give the window it answers.',
  ],
  stale: [
    { why: 'stale' },
    'changed nothing: a reference given here no longer matches the window. Read it again with Computer find or Computer read, then decide.',
  ],
  'needs-permission': [
    { why: 'needs-permission', missing: ['accessibility', 'screen-recording'] },
    'did not run: the system has not given omne Accessibility and Screen Recording yet. First ask the person to give it in System Settings, under Privacy & Security. Then send the same call again.',
  ],
  'app-withheld': [
    { why: 'app-withheld' },
    'did not run: the system keeps this application from omne. First ask the person to add it in System Settings, under Privacy & Security. Then send the same call again.',
  ],
  'away locked': [
    away('locked'),
    'did not run: the screen is locked. First go on with what needs no desktop, until the person has unlocked it. Then send the same call again.',
  ],
  'away another-user': [
    away('another-user'),
    'did not run: another login user is using the screen. First go on with what needs no desktop, until the person is back at it. Then send the same call again.',
  ],
  'away another-server': [
    away('another-server'),
    'did not run: another server of this login user already uses the desktop. First tell the person, who can stop the other one. Then send the same call again.',
  ],
  'away another-tenant': [
    away('another-tenant'),
    'did not run: the desktop of this machine is not given to this tenant. Whoever runs this server sets whose it is: go on without the desktop.',
  ],
  'away list-unread': [
    away('list-unread'),
    'broke inside: the list of applications to keep out of cannot be read, and nothing is looked at without it. This is a fault of the tool, not of your call. Nothing was done.',
  ],
  'away helper': [
    away('helper'),
    'broke inside: the program that looks at the desktop does not answer. This is a fault of the tool, not of your call. Nothing was done.',
  ],
  'away unsupported': [
    away('unsupported'),
    'did not run: the desktop of this system cannot be looked at yet. Sending it again will not help. Instead: go on without it.',
  ],
}

describe('a call that was not done', () => {
  it.each(Object.entries(LINES))('says why and what to do: %s', (_, [why, line]) => {
    const said = refusalText('open', why, { app: 'Prefs' })
    expect(said.replace(/^Computer open:? /u, '')).toBe(line)
  })
})
