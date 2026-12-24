import type { Allowed, Answer, ListChange, WindowBrief } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { runsWhenOpened } from '../src/files.ts'
import { Desktop, type AppFacts, type FileFacts } from '../src/index.ts'
import {
  appFacts,
  scriptedActing,
  scriptedDesktop,
  scriptedEyes,
  seen,
  type ScriptedApp,
} from '../src/testing.ts'

const EDITOR = appFacts('Editor')
const TERMINAL = appFacts('Terminal', { runsScripts: true })
const AUTOMATOR = appFacts('Automator', { part: 'automation' })
const file = (path: string, types: readonly string[], opener: AppFacts | null = EDITOR) =>
  ({ path, id: '1', types, opener }) satisfies FileFacts
const SHELL_SCRIPT = ['public.shell-script', 'public.script', 'public.source-code', 'public.text']

describe('what a file does when it is opened', () => {
  it.each<[string, FileFacts, boolean, boolean]>([
    // What it is, in an editor, in what runs scripts.
    ['words', file('/a/plan.txt', ['public.plain-text', 'public.text']), false, false],
    ['a table', file('/a/costs.csv', ['public.comma-separated-values-text']), false, false],
    ['a kind nobody knows', file('/a/costs.zzz', ['public.data'], null), false, false],
    ['a script', file('/a/build.sh', SHELL_SCRIPT, TERMINAL), false, true],
    [
      'a script a terminal starts by itself',
      file('/a/build.command', ['com.apple.terminal.shell-script', ...SHELL_SCRIPT], TERMINAL),
      false,
      true,
    ],
    [
      'source the system also counts among its programs',
      file('/a/x.js', [
        'com.netscape.javascript-source',
        'public.source-code',
        'public.executable',
      ]),
      false,
      true,
    ],
    ['an application', file('/a/X.app', ['com.apple.application-bundle']), true, true],
    ['one with its name changed', file('/a/X', ['com.apple.application']), true, true],
    ['a program', file('/a/run', ['public.unix-executable', 'public.executable']), true, true],
    ['a workflow', file('/a/x.workflow', ['public.folder']), true, true],
    ['a workflow in capitals', file('/a/X.WORKFLOW', ['public.folder']), true, true],
    ['a way to another file', file('/a/x.fileloc', ['public.data']), true, true],
    ['a profile', file('/a/x', ['com.apple.mobileconfig']), true, true],
    ['an image of a disk', file('/a/x.dmg', ['public.disk-image']), true, true],
    ['settings a terminal takes', file('/a/x.zzz', ['public.data'], TERMINAL), true, true],
    ['what a part of the system takes', file('/a/x.zzz', ['public.data'], AUTOMATOR), true, true],
  ])('%s', (_name, facts, inEditor, inRunner) => {
    expect(runsWhenOpened(facts, EDITOR)).toBe(inEditor)
    expect(runsWhenOpened(facts, AUTOMATOR)).toBe(inRunner)
  })
})

const PLAN = file('/a/plan.txt', ['public.text'])
const allowed: Allowed = { app: 'Editor', class: 'ordinary', site: null }
const LOOK_ONLY = { category: 'public.app-category.finance' }
const editor = (more: Partial<ScriptedApp> = {}): ScriptedApp => ({
  facts: EDITOR,
  run: 'editor#1',
  windows: [{ id: '1', title: 'Old', elements: [seen('a', 'text area', '')] }],
  ...more,
})
function world(app = editor()) {
  const paper = scriptedDesktop([app])
  paper.files[PLAN.path] = PLAN
  const changes: ListChange[] = []
  const acting = scriptedActing(paper)
  const desktop = new Desktop({
    eyes: scriptedEyes(paper),
    ...acting,
    owner: async () => 'mine',
    given: [],
    tenant: { changes: async () => changes, denied: async () => [] },
    now: () => '',
    mark: 'm',
  })
  const open = (path = PLAN.path, scope = 's') =>
    desktop.open('mine', scope, { allowed, window: null, file: path })
  return { paper, desktop, changes, open, ...acting }
}
const told = (answer: Answer<WindowBrief>) =>
  answer.kind === 'given' ? answer.value.window.title : answer.refusal.why

describe('opening a file', () => {
  it('takes the window that shows it, also where the application had others', async () => {
    const { paper, open } = world()
    expect(told(await open())).toBe(PLAN.path)
    expect(paper.asked).toContain(`open ${PLAN.path} in ${EDITOR.key}`)
  })

  it('starts the application with it, and says so', async () => {
    const { open } = world(editor({ run: null, windows: [] }))
    expect(await open()).toMatchObject({ value: { launch: { cameForward: false } } })
  })

  it('takes the only window that came up where the application does not say what it shows', async () => {
    const old = { id: '1', title: 'Old', elements: [] }
    const { open } = world(editor({ onFile: () => [old, { id: '2', title: 'New', elements: [] }] }))
    expect(told(await open())).toBe('New')
  })

  it('lists the windows where more than one may be it', async () => {
    const [one, other] = [
      { id: '2', title: 'New', elements: [] },
      { id: '3', title: 'Newer', elements: [] },
    ]
    const { open } = world(editor({ onFile: () => [one, other] }))
    expect(told(await open())).toBe('many-windows')
  })

  it('hands nothing over that is not there, would run, or is another by then', async () => {
    const { paper, open } = world()
    expect(told(await open('/a/none.txt'))).toBe('no-such-file')
    paper.files['/a/X.app'] = file('/a/X.app', ['com.apple.application-bundle'])
    expect(told(await open('/a/X.app'))).toBe('runs-when-opened')
    const eyes = scriptedEyes(paper)
    expect(await eyes.openFile(EDITOR.key, { path: PLAN.path, id: 'before' }, 0)).toBe('changed')
    expect(paper.asked.filter(each => each.startsWith('open /a/X.app'))).toEqual([])
  })

  it('leaves alone what may only be looked at, until the person lets an application for money in', async () => {
    const { paper, open } = world(editor({ facts: { ...EDITOR, runsScripts: true } }))
    expect(await open()).toMatchObject({ refusal: { why: 'look-only', liftable: false } })
    const money = world(editor({ facts: { ...EDITOR, ...LOOK_ONLY } }))
    expect(await money.open()).toMatchObject({ refusal: { why: 'look-only', liftable: true } })
    money.changes.push({ change: 'let-in', key: EDITOR.key, name: 'Editor' })
    expect(told(await money.open())).toBe(PLAN.path)
    expect(paper.asked.some(each => each.startsWith('open '))).toBe(false)
  })

  it('does not hand another to an application that came forward over one, and starts one as before', async () => {
    const { paper, open } = world()
    paper.comesForward = true
    expect(told(await open())).toBe(PLAN.path)
    expect(told(await open())).toBe('no-quiet-way')
    paper.apps[0]!.run = null
    expect(told(await open())).toBe(PLAN.path)
  })

  it('waits for the steps of another session in the same application, and hands nothing over once stopped', async () => {
    const { desktop, hands, open, paper, guard } = world()
    const window = { allowed, window: null }
    const mine = await desktop.open('mine', 'other', window)
    if (mine.kind === 'refused') throw new Error(mine.refusal.why)
    const found = await desktop.read('mine', 'other', {
      ...window,
      window: mine.value.window.window,
      what: 'structure',
      scope: null,
      cursor: null,
    })
    const [, ref] = /ref=(\S+)/u.exec(found.kind === 'given' ? found.value.content : '')!
    let go: () => void = () => {}
    hands.next = () => new Promise(done => (go = () => done({ kind: 'sent', kept: true })))
    const acting = desktop.act('mine', 'other', {
      allowed,
      window: mine.value.window.window,
      steps: [{ do: 'fill', on: ref!, text: 'x', where: 'all', finish: 'leave' }],
      look: false,
    })
    await expect.poll(() => hands.did.length).toBe(1)
    const opening = open()
    await new Promise(done => setTimeout(done, 20))
    expect(paper.asked.some(each => each.startsWith('open '))).toBe(false)
    guard.press('l')
    go()
    await acting
    expect(told(await opening)).toBe('locked')
    expect(paper.asked.some(each => each.startsWith('open '))).toBe(false)
  })
})
