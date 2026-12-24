import type { AppIdentity, Refusal } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { refusalText } from '../src/index.ts'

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
    'reason=no-such-app S: there is no such application; apps lists them',
  ],
  'no-such-app with near names': [
    { why: 'no-such-app', near: ['Notes', 'Note "2"'] },
    'reason=no-such-app S: there is no such application; near names: "Notes", "Note \\"2\\""; apps lists them',
  ],
  'many-apps': [
    { why: 'many-apps', apps: [app, { ...app, key: 'key.two' }] },
    'reason=many-apps S: several applications have this name; name one by its app:\n- app="key.prefs" name="Prefs" kind=sensitive\n- app="key.two" name="Prefs" kind=sensitive',
  ],
  'many-windows': [
    { why: 'many-windows', windows: [{ window: 'w1', title: 'Plan', width: 800, height: 600 }] },
    'reason=many-windows S: it has several windows; open one with window:\n- window=w1 "Plan" 800x600',
  ],
  'other-class': [
    { why: 'other-class', app },
    'reason=other-class S: "Prefs" is of the kind sensitive; call again with kind=sensitive',
  ],
  'other-site': [
    { why: 'other-site', site: 'b.example' },
    'reason=other-site S: the window shows b.example now, not the site this was allowed for; open it again',
  ],
  'other-site unknown': [
    { why: 'other-site', site: null },
    'reason=other-site S: the window shows a page whose site cannot be told now, not the site this was allowed for; open it again',
  ],
  'off-limits': [
    { why: 'off-limits', by: 'product', words: null },
    'reason=off-limits limited-by="a rule of the product" can-change=no S: this application is never looked at',
  ],
  'off-limits in the words of the tenant': [
    { why: 'off-limits', by: 'tenant', words: 'Ask first.' },
    'reason=off-limits limited-by="a setting" can-change=yes S: Ask first.',
  ],
  'not-running-and-not-started': [
    { why: 'not-running-and-not-started', by: 'product' },
    'reason=not-running-and-not-started limited-by="a rule of the product" can-change=no S: it is not running, and applications of this sort are looked at only while the person has them open',
  ],
  'person-here': [
    { why: 'person-here' },
    'reason=person-here limited-by="the person at the machine" can-change=yes S: the person is at work, and it might come to the front when it starts; nothing was started. Do something else first',
  ],
  'no-window': [{ why: 'no-window' }, 'reason=no-window S: it shows no window now'],
  'not-on-screen': [
    { why: 'not-on-screen' },
    'reason=not-on-screen S: the window cannot be seen now: it is minimized or on another desktop',
  ],
  'not-answering': [
    { why: 'not-answering' },
    'reason=not-answering S: the application does not answer now; its windows are as they were. Wait a little and try again with the same references',
  ],
  'passwords-unsure': [
    { why: 'passwords-unsure' },
    'reason=passwords-unsure S: where the password fields in this window are could not be told in time, so no picture of it is given; read it instead, or try again once it has finished loading',
  ],
  closed: [
    { why: 'closed' },
    'reason=closed S: this window is gone, or not one of this session; open the application again',
  ],
  stale: [
    { why: 'stale' },
    'reason=stale S: this no longer matches the window; look again with find or read',
  ],
  'needs-permission': [
    { why: 'needs-permission', missing: ['accessibility', 'screen-recording'] },
    'reason=needs-permission limited-by="the system" can-change=yes S: the system has not given omne Accessibility and Screen Recording yet',
  ],
  'app-withheld': [
    { why: 'app-withheld' },
    'reason=app-withheld limited-by="the system" can-change=yes S: the system keeps this application from omne; the person can add it in System Settings, under Privacy & Security',
  ],
  'away locked': [
    away('locked'),
    'reason=away limited-by="the person at the machine" can-change=yes S: the screen is locked',
  ],
  'away another-user': [
    away('another-user'),
    'reason=away limited-by="the person at the machine" can-change=yes S: another login user is using the screen',
  ],
  'away another-server': [
    away('another-server'),
    'reason=away limited-by="the person at the machine" can-change=yes S: another server of this login user already uses the desktop',
  ],
  'away another-tenant': [
    away('another-tenant'),
    'reason=away limited-by="this installation" can-change=no S: the desktop of this machine is not given to this tenant; whoever runs this server sets whose it is',
  ],
  'away helper': [
    away('helper'),
    'reason=away S: the program that looks at the desktop does not answer',
  ],
  'away unsupported': [
    away('unsupported'),
    'reason=away limited-by="the system" can-change=no S: this system is not supported yet',
  ],
}

describe('a call that was not done', () => {
  it.each(Object.entries(LINES))('says why, who limits it and what to do: %s', (_, [why, line]) => {
    expect(refusalText(why, 'S')).toBe(`rejected ${line}`)
  })
})
