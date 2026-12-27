import type { Allowed, Answer, ListChange, WindowBrief } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { runsWhenOpened } from '../src/files.ts'
import {
  DEFAULT_DESKTOP_POLICY,
  Desktop,
  type AppFacts,
  type DesktopPolicy,
  type FileFacts,
  type Timers,
} from '../src/index.ts'
import {
  appFacts,
  quickTimers,
  scriptedActing,
  scriptedDesktop,
  scriptedEyes,
  seen,
  type ScriptedApp,
  type ScriptedWindow,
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
function world(app = editor(), policy: Partial<DesktopPolicy> = {}, timers?: Timers) {
  const paper = scriptedDesktop([app])
  paper.files[PLAN.path] = PLAN
  const changes: ListChange[] = []
  const acting = scriptedActing(paper)
  const eyes = scriptedEyes(paper)
  const desktop = new Desktop({
    eyes,
    ...acting,
    owner: async () => 'mine',
    given: [],
    tenant: { changes: async () => changes, denied: async () => [] },
    now: () => '',
    mark: 'm',
    policy,
    ...(timers && { timers }),
  })
  const open = (path = PLAN.path, scope = 's') =>
    desktop.open('mine', scope, { allowed, window: null, file: path })
  return { paper, eyes, desktop, changes, open, ...acting }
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

  it('takes it as soon as it stands where none of the others there ever said what it shows', async () => {
    const old = { id: '1', title: 'Old', elements: [] }
    const { open } = world(
      editor({ onFile: () => [old, { id: '2', title: 'New', elements: [] }] }),
      { fileMs: 1e9 },
    )
    expect(told(await open())).toBe('New')
  })

  const titled = (id: string, title: string): ScriptedWindow => ({ id, title, elements: [] })
  const [OLD, SPLASH] = [titled('1', 'Old'), titled('2', 'Splash')]
  const [NEXT, NEW] = [titled('3', 'Next'), titled('4', 'New')]
  const SAYS = { ...OLD, document: '/a/other.txt' }
  const SHOWS = { ...NEW, document: PLAN.path }
  it.each<
    [string, readonly ScriptedWindow[], Readonly<Record<number, readonly ScriptedWindow[]>>, string]
  >([
    [
      'waits on for the one that shows it where the others there say what they show',
      [SAYS],
      { 0: [SAYS, SPLASH], 5000: [SAYS, SPLASH, SHOWS] },
      'New',
    ],
    [
      'waits on where there was none before, as what comes first may be another',
      [],
      { 0: [SPLASH], 5000: [SPLASH, SHOWS] },
      'New',
    ],
    [
      'takes none that did not stand, and counts anew for each',
      [OLD],
      { 0: [OLD, SPLASH], 600: [OLD, NEXT], 1200: [OLD, NEW] },
      'New',
    ],
    [
      'takes the only new one once its time is over, also where others say what they show',
      [SAYS],
      { 0: [SAYS, NEW] },
      'New',
    ],
    ['stays with the one there is where none is new', [SAYS], { 0: [SAYS] }, 'Old'],
  ])('%s', async (_name, windows, coming, title) => {
    const quick = quickTimers()
    const after = (ms: number, then: () => void) =>
      quick.after(ms, () => {
        const at = Object.keys(coming).findLast(from => Number(from) > 0 && +from <= quick.now())
        if (at !== undefined) paper.apps[0]!.windows = [...coming[Number(at)]!]
        then()
      })
    const { paper, open } = world(
      editor({ windows: [...windows], onFile: () => [...coming[0]!] }),
      {},
      { ...quick, after },
    )
    expect(told(await open())).toBe(title)
  })

  it('waits for its window no longer than until it is stopped', async () => {
    const { paper, desktop, open } = world(editor({ onFile: () => [] }), { fileMs: 1e9 })
    const opening = open()
    await expect.poll(() => paper.asked.some(each => each.startsWith('open '))).toBe(true)
    await desktop.stop('mine', 's')
    expect(told(await opening)).toBe('cut-off')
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
    expect(await eyes.openFile(EDITOR.key, { path: PLAN.path, id: 'before' }, 'o1', 0)).toBe(
      'changed',
    )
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

  it('keeps the application until the window of the file is up, which then takes what is typed there', async () => {
    const app = editor()
    const { desktop, hands, paper, open } = world(app, {
      fileMs: 1e9,
      acting: { ...DEFAULT_DESKTOP_POLICY.acting, turnMs: 1e9 },
    })
    const old = app.windows![0]!
    paper.apps[0]!.onFile = () => [old]
    const mine = await desktop.open('mine', 'other', { allowed, window: null })
    const { window } = mine.kind === 'given' ? mine.value.window : { window: 'none' }
    const opening = open()
    await expect.poll(() => paper.asked.some(each => each.startsWith('open '))).toBe(true)
    const steps = [{ do: 'press', key: 's', held: ['cmd'] }] as const
    const acting = desktop.act('mine', 'other', { allowed, window, steps, look: false })
    await new Promise(done => setTimeout(done, 20))
    expect(hands.did).toEqual([])
    paper.apps[0]!.windows = [old, { id: '2', title: 'New', elements: [], document: PLAN.path }]
    expect(told(await opening)).toBe('New')
    await acting
    expect(hands.did).toHaveLength(1)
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

describe('opening a file that is stopped, or comes to its turn late', () => {
  const held = (policy: Partial<DesktopPolicy> = {}) => {
    const at = world(editor(), policy)
    let go: () => void = () => {}
    const gate = new Promise<void>(resolve => (go = resolve))
    const names: string[] = []
    at.paper.opening = async batch => {
      names.push(batch)
      await gate
      return at.hands.halted.includes(batch) ? 'halted' : undefined
    }
    return { ...at, names, go }
  }

  it('is kept back under its own name while the application is not asked yet, and says that nothing was done', async () => {
    const { desktop, names, hands, paper, open, go } = held()
    const opening = open()
    await expect.poll(() => names.length).toBe(1)
    const stopping = desktop.stop('mine', 's')
    await expect.poll(() => hands.halted).toEqual(names)
    go()
    await stopping
    expect(await opening).toEqual({ kind: 'refused', refusal: { why: 'cut-off' } })
    expect(paper.asked.some(each => each.startsWith('open '))).toBe(false)
  })

  it('is over before its session is said to be let go of', async () => {
    const { desktop, names, open, go } = held()
    const opening = open()
    await expect.poll(() => names.length).toBe(1)
    let over: boolean | undefined
    const releasing = desktop.release('s').then(answer => (over = answer))
    for (let turn = 0; turn < 10; turn += 1) await new Promise(setImmediate)
    expect(over).toBeUndefined()
    go()
    expect(await releasing).toBe(true)
    expect((await opening).kind).toBe('refused')
  })

  it('is not said to be let go of while nobody can tell whether it still comes', async () => {
    const { desktop, names, open, go } = held({ releaseMs: 500 })
    const opening = open()
    await expect.poll(() => names.length).toBe(1)
    expect(await desktop.release('s')).toBe(false)
    go()
    await opening
    expect(await desktop.release('s')).toBe(true)
  })

  it('says that the file was handed over where it was stopped only after that', async () => {
    const { desktop, paper, open } = world()
    paper.apps[0]!.onFile = () => {
      void desktop.stop('mine', 's')
      return [{ id: '2', title: 'New', elements: [] }]
    }
    expect(await open()).toEqual({
      kind: 'refused',
      refusal: { why: 'cut-off' },
      did: 'handed-file',
    })
  })

  it('waits no longer for a window of it once it was stopped', async () => {
    const { desktop, paper, open } = world()
    paper.apps[0]!.onFile = () => {
      void desktop.stop('mine', 's')
      return []
    }
    const asked = () => paper.asked.length
    expect(await open()).toMatchObject({ refusal: { why: 'cut-off' }, did: 'handed-file' })
    const after = asked()
    for (let turn = 0; turn < 20; turn += 1) await new Promise(setImmediate)
    expect(asked()).toBe(after)
  })

  it('hands no second file to an application that came forward over the first while it waited', async () => {
    const { paper, open, names, go } = held()
    paper.comesForward = true
    const both = [open(PLAN.path, 's'), open(PLAN.path, 't')]
    await expect.poll(() => names.length).toBe(1)
    go()
    const [first, second] = await Promise.all(both)
    expect(first).toMatchObject({ value: { launch: { started: false, cameForward: true } } })
    expect(told(second!)).toBe('no-quiet-way')
    expect(names).toHaveLength(1)
  })
})

describe('what is said of an application that was started or came forward', () => {
  const closed = () => editor({ run: null, windows: [] })
  const plain = (at: ReturnType<typeof world>, scope = 's') =>
    at.desktop.open('mine', scope, { allowed, window: null })

  it('is that it was started, also where it came to nothing after that', async () => {
    expect(await plain(world(closed()))).toEqual({
      kind: 'refused',
      refusal: { why: 'no-window' },
      did: 'started',
    })
    const at = world(editor({ run: null }))
    const given = await plain(at)
    expect(given).toMatchObject({ value: { launch: { started: true, cameForward: false } } })
    expect(given).not.toHaveProperty('did')
    expect(await plain(world(editor({ windows: [] })))).not.toHaveProperty('did')
  })

  it('is no mark against files where it only came forward because it was started', async () => {
    const at = world(closed())
    at.paper.comesForward = true
    expect(await at.open()).toMatchObject({ value: { launch: { cameForward: true } } })
    at.paper.comesForward = false
    const again = await at.open()
    expect(told(again)).toBe(PLAN.path)
    expect(again).toMatchObject({ value: { launch: null } })
    expect(at.account.ways).toEqual({})
  })

  it('is brought out of sight before it is handed one: what the system hands a file comes to the front of its windows', async () => {
    const { paper, open } = world(closed())
    await open()
    const done = paper.asked.filter(each => /^(?:start|stage|open)/u.test(each))
    expect(done.map(each => each.split(' ')[0])).toEqual(['start', 'stage', 'open'])
    // Asked for a window it would make an empty one beside that of the file.
    expect(done[1]).toMatch(/for a file$/u)
  })

  it('is asked of the hands under another name each time, and not at all once the call is stopped', async () => {
    const at = world(closed())
    const names: string[] = []
    at.paper.opening = async batch => void names.push(batch)
    await at.open()
    await at.open()
    // Once to start it, and once for each file.
    expect(new Set(names).size).toBe(names.length)
    expect(names).toHaveLength(3)
    const late = world(closed())
    const { apps } = late.eyes
    late.eyes.apps = async () => {
      void late.desktop.stop('mine', 's')
      await new Promise(setImmediate)
      return apps()
    }
    expect(await plain(late)).toEqual({ kind: 'refused', refusal: { why: 'cut-off' } })
    expect(late.paper.asked.some(each => each.startsWith('start'))).toBe(false)
  })
})

describe('a file in an application that shows pages', () => {
  const BROWSER = appFacts('Editor', { opensWebAddresses: true })
  const page = (document: string | undefined, site: string) => ({
    id: '9',
    title: 'Page',
    elements: [],
    site,
    ...(document === undefined ? {} : { document }),
  })
  const opened = async (asked: string | null, shows: ReturnType<typeof page>) => {
    const { desktop } = world(editor({ facts: BROWSER, onFile: () => [shows] }))
    return desktop.open('mine', 's', {
      allowed: { app: 'Editor', class: 'web', site: asked },
      window: null,
      file: PLAN.path,
    })
  }
  it('is what was allowed, whatever address it is shown under', async () => {
    expect((await opened('file:', page(PLAN.path, 'http://localhost'))).kind).toBe('given')
    expect((await opened('file:', page(undefined, 'file:'))).kind).toBe('given')
  })
  it('is no way to the site that is up in it', async () => {
    expect(await opened('file:', page(undefined, 'https://bank.example'))).toMatchObject({
      refusal: { why: 'other-site' },
      did: 'handed-file',
    })
  })
})
