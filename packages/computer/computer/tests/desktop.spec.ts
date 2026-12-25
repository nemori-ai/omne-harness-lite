import type { Allowed, Answer, Denied, ListChange, Refusal } from '@omne-harness/computer-contract'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { Desktop, desktopOwner, type DesktopPolicy, type Exclusion } from '../src/index.ts'
import {
  appFacts,
  scriptedActing,
  scriptedDesktop,
  scriptedEyes,
  seen,
  type ScriptedApp,
} from '../src/testing.ts'

const TENANT = 'mine'
const FREE = {
  ...scriptedActing(scriptedDesktop([])),
  given: [],
  tenant: { changes: async () => [], denied: async () => [] },
}
const NOTES: Allowed = { app: 'Notes', class: 'ordinary', site: null }
const notes = (): ScriptedApp => ({
  facts: appFacts('Notes'),
  run: 'notes#1',
  windows: [
    {
      id: '7',
      title: 'Plan',
      elements: [
        seen('a', 'heading', 'Plan'),
        seen('b', 'field', 'City', 'Lisbon'),
        seen('c', 'group', ''),
      ],
    },
  ],
})

function world(apps: ScriptedApp[] = [notes()], policy: Partial<DesktopPolicy> = {}) {
  const paper = scriptedDesktop(apps)
  const given: Exclusion[] = []
  const says: { changes?: ListChange[] | undefined; denied?: Denied[] | undefined } = {
    changes: [],
    denied: [],
  }
  const acting = scriptedActing(paper)
  const desktop = new Desktop({
    eyes: scriptedEyes(paper),
    ...acting,
    owner: async () => TENANT,
    given,
    tenant: { changes: async () => says.changes, denied: async () => says.denied },
    now: () => '2026-01-01T00:00:00Z',
    mark: 'm',
    policy,
  })
  const open = (allowed = NOTES, window: string | null = null, scope = 's') =>
    desktop.open(TENANT, scope, { allowed, window })
  return { paper, desktop, given, says, open, ...acting }
}
const valueOf = <T>(answer: Answer<T>): T => {
  if (answer.kind === 'refused') throw new Error(JSON.stringify(answer.refusal))
  return answer.value
}
const whyOf = (answer: Answer<unknown>): Refusal['why'] | 'given' =>
  answer.kind === 'given' ? 'given' : answer.refusal.why

describe('looking at a window', () => {
  it('opens the only window of a running application with its outline, starting nothing and asking for no picture', async () => {
    const { paper, open } = world()
    const brief = valueOf(await open())
    expect(brief).toMatchObject({
      app: 'Notes',
      reading: 'whole',
      more: 1,
      frame: null,
      launch: null,
    })
    expect(brief.outline.map(({ role, name, value }) => [role, name, value])).toEqual([
      ['heading', 'Plan', null],
      ['field', 'City', 'Lisbon'],
    ])
    expect(paper.asked).toEqual(['stage notes#1', 'look 7'])
  })

  it('brings a picture along when the structure tells nothing, unless the system keeps pictures back', async () => {
    const { paper, open } = world([
      { ...notes(), windows: [{ id: '7', title: '', elements: [seen('c', 'group', '')] }] },
    ])
    expect(valueOf(await open())).toMatchObject({
      reading: 'none',
      frame: { image: { mediaType: 'image/png' } },
    })
    paper.readiness = { kind: 'ready', missing: ['screen-recording'] }
    expect(valueOf(await open())).toMatchObject({ reading: 'none', frame: null })
  })

  it('says a structure is partial or still being built rather than whole', async () => {
    const { paper, open } = world()
    paper.apps[0]!.windows[0]!.complete = false
    expect(valueOf(await open()).reading).toBe('partial')
    paper.apps[0]!.windows[0]!.building = true
    expect(valueOf(await open()).reading).toBe('building')
  })

  it('lists the windows when there are several, and opens the one that is then named', async () => {
    const { paper, open } = world()
    paper.apps[0]!.windows.push({
      id: '8',
      title: 'Plan',
      elements: [seen('z', 'heading', 'Other')],
    })
    const answer = await open()
    if (answer.kind !== 'refused' || answer.refusal.why !== 'many-windows')
      throw new Error(whyOf(answer))
    const second = answer.refusal.windows[1]!.window
    expect(valueOf(await open(NOTES, second)).outline[0]?.name).toBe('Other')
  })

  it('finds by name or value and by role, and says how many more there are', async () => {
    const { desktop, open } = world(undefined, { matches: 1 })
    const { window } = valueOf(await open()).window
    const find = async (query: string, role: string | null = null) =>
      valueOf(await desktop.find(TENANT, 's', { allowed: NOTES, window, query, role }))
    expect(await find('lisb')).toMatchObject({ items: [{ name: 'City' }], more: 0 })
    expect(await find('')).toMatchObject({ items: [{ name: 'Plan' }], more: 2 })
    expect(await find('', 'field')).toMatchObject({ items: [{ name: 'City' }], more: 0 })
  })

  it('reads on where it stopped, to the last character, and not after another look took its place', async () => {
    const { desktop, open } = world(undefined, { readChars: 5 })
    const { window } = valueOf(await open()).window
    const read = (cursor: string | null) =>
      desktop.read(TENANT, 's', { allowed: NOTES, window, what: 'text', scope: null, cursor })
    let [text, cursor] = ['', null as string | null]
    do {
      const part = valueOf(await read(cursor))
      text += part.content
      cursor = part.cursor
    } while (cursor !== null)
    expect(text).toBe('Plan\nCity: Lisbon')
    const first = valueOf(await read(null)).cursor
    await read(null)
    expect(whyOf(await read(first))).toBe('stale')
  })
})

describe('an application that hangs', () => {
  it('is said to not answer, whatever is asked of it, and what it had before is still good once it answers', async () => {
    const { paper, desktop, open } = world()
    const brief = valueOf(await open())
    const { window } = brief.window
    const [element] = brief.outline
    const app = paper.apps[0]!
    const looks = () =>
      Promise.all([
        open(),
        open(NOTES, window),
        desktop.find(TENANT, 's', { allowed: NOTES, window, query: '', role: null }),
        desktop.read(TENANT, 's', {
          allowed: NOTES,
          window,
          what: 'text',
          scope: element!.ref,
          cursor: null,
        }),
        desktop.shot(TENANT, 's', { allowed: NOTES, window, scope: null, longSide: 100 }),
      ])
    app.hangs = true
    expect((await looks()).map(whyOf)).toEqual(Array(5).fill('not-answering'))
    app.hangs = false
    expect((await looks()).map(whyOf)).toEqual(Array(5).fill('given'))
  })

  it('gives no picture while where its passwords are cannot be told, and opens without one', async () => {
    const { paper, desktop, open } = world()
    const { window } = valueOf(await open()).window
    paper.apps[0]!.windows[0]!.building = true
    const shot = await desktop.shot(TENANT, 's', {
      allowed: NOTES,
      window,
      scope: null,
      longSide: 9,
    })
    expect(whyOf(shot)).toBe('passwords-unsure')
    expect(valueOf(await open())).toMatchObject({ reading: 'building', frame: null })
  })
})

describe('what a reference means', () => {
  it('is never taken for one that a holder before gave, though both had looked at as many windows', async () => {
    const paper = scriptedDesktop([notes()])
    const holder = (mark: string) =>
      new Desktop({
        ...FREE,
        eyes: scriptedEyes(paper),
        owner: async () => TENANT,
        now: () => '',
        mark,
      })
    const [before, after] = [holder('a'), holder('b')]
    const openOn = async (desktop: Desktop) =>
      valueOf(await desktop.open(TENANT, 's', { allowed: NOTES, window: null })).window.window
    const old = await openOn(before)
    const now = await openOn(after)
    const shot = (window: string) =>
      after.shot(TENANT, 's', { allowed: NOTES, window, scope: null, longSide: 100 })
    expect(whyOf(await shot(now))).toBe('given')
    expect(whyOf(await shot(old))).toBe('closed')
  })

  it('is refused for another scope, another application, and after the scope let go', async () => {
    const other = { ...notes(), facts: appFacts('Mail'), run: 'mail#1', windows: [] }
    const { desktop, open } = world([notes(), other])
    const { window } = valueOf(await open()).window
    const shot = (scope: string, allowed = NOTES) =>
      desktop.shot(TENANT, scope, { allowed, window, scope: null, longSide: 100 })
    expect(whyOf(await shot('s'))).toBe('given')
    expect(whyOf(await shot('t'))).toBe('closed')
    expect(whyOf(await shot('s', { ...NOTES, app: 'Mail' }))).toBe('closed')
    expect(await desktop.done(TENANT, 's', null)).toEqual({ kind: 'given', value: { released: 1 } })
    expect(whyOf(await shot('s'))).toBe('closed')
  })

  it('takes no element of another window, and none that is gone', async () => {
    const { paper, desktop, open } = world()
    const brief = valueOf(await open())
    const { outline } = brief
    const { window } = brief.window
    const read = (scope: string) =>
      desktop.read(TENANT, 's', { allowed: NOTES, window, what: 'text', scope, cursor: null })
    expect(valueOf(await read(outline[1]!.ref)).content).toContain('City: Lisbon')
    expect(whyOf(await read('w999:b'))).toBe('stale')
    paper.apps[0]!.windows[0]!.elements.splice(1, 1)
    expect(whyOf(await read(outline[1]!.ref))).toBe('stale')
  })

  it('never reads another window than the one it was given for, whatever closes, opens again or shares a title', async () => {
    const step = fc.record({
      do: fc.constantFrom('close', 'open', 'restart', 'look'),
      at: fc.nat(3),
    })
    await fc.assert(
      fc.asyncProperty(fc.array(step, { maxLength: 25 }), async steps => {
        const { paper, desktop, open } = world([{ ...notes(), windows: [] }])
        const app = paper.apps[0]!
        const given = new Map<string, string>()
        let next = 0
        for (const { do: what, at } of steps) {
          if (what === 'open') {
            const id = String((next += 1))
            app.windows.push({
              id,
              title: 'Same',
              elements: [seen('x', 'heading', `inside ${id}`)],
            })
          } else if (what === 'close') app.windows.splice(at % Math.max(app.windows.length, 1), 1)
          else if (what === 'restart') {
            app.run = `notes#${(next += 1)}`
            app.windows = []
          } else {
            const answer = await open()
            if (answer.kind === 'given')
              given.set(answer.value.window.window, answer.value.outline[0]!.name)
          }
          for (const [window, inside] of given) {
            const answer = await desktop.read(TENANT, 's', {
              allowed: NOTES,
              window,
              what: 'text',
              scope: null,
              cursor: null,
            })
            if (answer.kind === 'given') expect(answer.value.content).toBe(inside)
            else expect(answer.refusal.why).toBe('closed')
          }
        }
      }),
    )
  })
})

describe('who may look', () => {
  it('gives another tenant one fixed answer to everything, and asks the machine nothing for it', async () => {
    const { paper, desktop } = world()
    const input = { allowed: NOTES, window: 'w1' }
    const answers = [
      await desktop.identify('other', 'Notes'),
      await desktop.apps('other'),
      await desktop.open('other', 's', { allowed: NOTES, window: null }),
      await desktop.find('other', 's', { ...input, query: '', role: null }),
      await desktop.read('other', 's', { ...input, what: 'text', scope: null, cursor: null }),
      await desktop.shot('other', 's', { ...input, scope: null, longSide: 1 }),
      await desktop.done('other', 's', null),
    ]
    const fixed = { kind: 'refused', refusal: { why: 'away', because: 'another-tenant' } }
    expect(answers).toEqual(answers.map(() => fixed))
    expect(paper.asked).toEqual([])
  })

  it('refuses a call allowed for another class than the application has, and names the right one', async () => {
    const { open } = world([{ ...notes(), facts: appFacts('Notes', { part: 'settings' }) }])
    expect(await open()).toMatchObject({
      refusal: { why: 'other-class', app: { name: 'Notes', class: 'sensitive' } },
    })
  })

  describe('in an application that opens web addresses', () => {
    const surf = (site: string | null): Allowed => ({ app: 'Surf', class: 'web', site })
    const [A, B] = ['https://a.example', 'https://b.example']
    const browsing = (...sites: readonly string[]) => {
      const [window] = notes().windows
      const windows = sites.map((site, at) => ({ ...window!, id: `${at}`, site }))
      const browser = { ...notes(), facts: appFacts('Surf', { opensWebAddresses: true }), windows }
      return { windows, ...world([browser]) }
    }

    it('refuses a window that shows another website than was allowed, and tells nothing of it', async () => {
      const { open } = browsing(B)
      expect(await open(surf(A))).toEqual({
        kind: 'refused',
        refusal: { why: 'other-site', site: B },
      })
    })

    it('gives nothing of a page the person went to after they had answered', async () => {
      const { windows, desktop, open } = browsing(A)
      const { window } = valueOf(await open(surf(A))).window
      const input = { allowed: surf(A), window }
      const [first] = valueOf(
        await desktop.find(TENANT, 's', { ...input, query: '', role: null }),
      ).items
      windows[0]!.site = B
      for (const scope of [null, first!.ref])
        expect([
          whyOf(await desktop.read(TENANT, 's', { ...input, what: 'text', scope, cursor: null })),
          whyOf(await desktop.shot(TENANT, 's', { ...input, scope, longSide: 100 })),
        ]).toEqual(['other-site', 'other-site'])
    })

    it('looks at the site only after the content is taken', async () => {
      const { paper, open } = browsing(A)
      await open(surf(A))
      expect(paper.asked).toEqual(['stage notes#1', 'look 0', 'site 0'])
    })

    it('tells the site of the window a call names, else of the first, and reads neither', async () => {
      const { paper, desktop, open } = browsing(A, B)
      const answer = await open(surf(A))
      if (answer.kind !== 'refused' || answer.refusal.why !== 'many-windows') throw new Error()
      const [, second] = answer.refusal.windows
      const siteOf = async (window: string | null) =>
        valueOf(await desktop.identify(TENANT, 'surf', window)).site
      expect([await siteOf(null), await siteOf(second!.window), await siteOf('w99')]).toEqual([
        A,
        B,
        null,
      ])
      expect(paper.asked).toEqual(['stage notes#1', 'site 0', 'site 1'])
      expect(whyOf(await open(surf(B), second!.window))).toBe('given')
    })
  })

  it('hides nothing of what is off limits but shows nothing of it either', async () => {
    const vault = { ...notes(), facts: appFacts('Vault', { givesPasswords: true }) }
    const { paper, desktop, open } = world([vault])
    expect(await open({ ...NOTES, app: 'Vault' })).toMatchObject({
      refusal: { why: 'off-limits', by: 'product' },
    })
    expect(valueOf(await desktop.apps(TENANT))).toMatchObject([
      { name: 'Vault', standing: 'off-limits' },
    ])
    expect(paper.asked).toEqual([])
  })

  const keepOut = (name: string): ListChange => ({
    change: 'keep-out',
    key: `key.${name.toLowerCase()}`,
    name,
  })
  const letIn: ListChange = { change: 'let-in', key: 'opens:web-addresses', name: 'web' }

  it('obeys what the tenant adds from the next call on, lets go of its window, and takes it up again', async () => {
    const { desktop, says, open } = world()
    const { window } = valueOf(await open()).window
    const shot = () =>
      desktop.shot(TENANT, 's', { allowed: NOTES, window, scope: null, longSide: 1 })
    says.changes = [keepOut('Notes')]
    expect(await shot()).toEqual({
      kind: 'refused',
      refusal: { why: 'off-limits', by: 'tenant', words: null },
    })
    expect(valueOf(await desktop.apps(TENANT))[0]!.standing).toBe('off-limits')
    says.changes = []
    expect(whyOf(await shot())).toBe('closed')
    expect(whyOf(await open())).toBe('given')
  })

  it('keeps its window when only the class of a call was wrong', async () => {
    const { desktop, open } = world()
    const { window } = valueOf(await open()).window
    const shot = (allowed: Allowed) =>
      desktop.shot(TENANT, 's', { allowed, window, scope: null, longSide: 1 })
    expect(whyOf(await shot({ ...NOTES, class: 'sensitive' }))).toBe('other-class')
    expect(whyOf(await shot(NOTES))).toBe('given')
  })

  it('says the words of the assembly, until the tenant lets it in', async () => {
    const facts = appFacts('Surf', { opensWebAddresses: true })
    const { given, says, open } = world([{ ...notes(), facts }])
    given.push({ what: { opens: 'web-addresses' }, by: 'assembly', words: 'Use the other one.' })
    const surf: Allowed = { app: 'Surf', class: 'web', site: null }
    expect(await open(surf)).toMatchObject({
      refusal: { why: 'off-limits', by: 'assembly', words: 'Use the other one.' },
    })
    says.changes = [letIn]
    expect(whyOf(await open(surf))).toBe('given')
  })

  it('looks at nothing while the list cannot be read', async () => {
    const { paper, desktop, says, open } = world()
    says.changes = undefined
    const unread = { kind: 'refused', refusal: { why: 'away', because: 'list-unread' } }
    expect([
      await open(),
      await desktop.apps(TENANT),
      await desktop.identify(TENANT, 'Notes'),
      await desktop.screenPicture(TENANT, { screen: '1', part: null }),
    ]).toEqual([unread, unread, unread, unread])
    expect(paper.asked).toEqual([])
  })

  it('never tells the title of a window in the list of applications', async () => {
    const { desktop } = world()
    expect(JSON.stringify(await desktop.apps(TENANT))).not.toContain('Plan')
  })
})

describe('starting an application', () => {
  const resting = (facts = appFacts('Notes')): ScriptedApp => ({ ...notes(), facts, run: null })

  it('starts one that is not running, and says when it came to the front', async () => {
    const { paper, open } = world([resting()])
    paper.comesForward = true
    expect(valueOf(await open()).launch).toEqual({ started: true, cameForward: true })
  })

  it('does not start one while the person is at work', async () => {
    const { paper, open } = world([resting()])
    paper.personRests = false
    expect(whyOf(await open())).toBe('person-here')
    expect(paper.apps[0]!.run).toBeNull()
  })

  it.each([{ runsScripts: true }, { category: 'public.app-category.finance' }])(
    'never starts one that may only be looked at: %j',
    async facts => {
      const { paper, open } = world([resting(appFacts('Notes', facts))])
      expect(whyOf(await open())).toBe('not-running-and-not-started')
      expect(paper.asked).toEqual([])
    },
  )

  it('leaves the windows of one that may only be looked at where they are', async () => {
    const running = { ...resting(appFacts('Notes', { runsScripts: true })), run: 'notes#1' }
    const { paper, open } = world([running])
    expect(whyOf(await open())).toBe('given')
    expect(paper.asked.filter(each => each.startsWith('stage'))).toEqual([])
  })
})

describe('why nobody can look now', () => {
  it('names the permission that is missing, and only where it is needed', async () => {
    const { paper, desktop, open } = world()
    const { window } = valueOf(await open()).window
    paper.readiness = { kind: 'ready', missing: ['screen-recording'] }
    expect(whyOf(await open())).toBe('given')
    const shot = { allowed: NOTES, window, scope: null, longSide: 1 }
    expect(await desktop.shot(TENANT, 's', shot)).toMatchObject({
      refusal: { why: 'needs-permission', missing: ['screen-recording'] },
    })
    paper.readiness = { kind: 'ready', missing: ['accessibility'] }
    expect(whyOf(await open())).toBe('needs-permission')
    expect(whyOf(await desktop.identify(TENANT, 'Notes'))).toBe('given')
  })

  it('passes on why the desktop is away, and an application the system keeps back', async () => {
    const { paper, open } = world()
    paper.apps[0]!.withheld = true
    expect(whyOf(await open())).toBe('app-withheld')
    paper.readiness = { kind: 'away', because: 'locked' }
    expect(await open()).toMatchObject({ refusal: { why: 'away', because: 'locked' } })
  })

  it('tells near names for one it does not know, and the applications for a name two have', async () => {
    const twin = { ...notes(), facts: appFacts('Notes', { key: 'key.twin' }), run: null }
    expect(await world().open({ ...NOTES, app: 'Not' })).toMatchObject({
      refusal: { why: 'no-such-app', near: ['Notes'] },
    })
    expect(await world([notes(), twin]).open()).toMatchObject({
      refusal: { why: 'many-apps', apps: [{ key: 'key.notes' }, { key: 'key.twin' }] },
    })
  })
})

describe('letting go', () => {
  it('of a scope takes all its windows from it and leaves the other scopes theirs', async () => {
    const { desktop, open } = world()
    const mine = valueOf(await open()).window.window
    const theirs = valueOf(await open(NOTES, null, 'other')).window.window
    desktop.release('s')
    desktop.release('nobody')
    const find = async (scope: string, window: string) =>
      whyOf(
        await desktop.find(TENANT, scope, { allowed: NOTES, window, query: 'city', role: null }),
      )
    expect([await find('s', mine), await find('other', theirs)]).toEqual(['closed', 'given'])
    expect(valueOf(await desktop.done(TENANT, 's', null))).toEqual({ released: 0 })
  })
})

describe('a picture that cannot be given', () => {
  it.each([
    ['is of a window that went', 'closed'],
    ['is of an element that went', 'stale'],
    ['is kept back by the system', 'app-withheld'],
    ['is of a window nobody sees', 'not-on-screen'],
  ])('%s: %s', async (_, why) => {
    const { paper, desktop, open } = world()
    const { window } = valueOf(await open()).window
    const [shown] = paper.apps[0]!.windows
    const scope = why === 'stale' ? `${window}:a` : null
    if (why === 'closed') paper.apps[0]!.windows = []
    if (why === 'stale') Object.assign(shown!, { elements: [] })
    if (why === 'app-withheld') paper.apps[0]!.withheld = true
    if (why === 'not-on-screen') Object.assign(shown!, { onScreen: false })
    const input = { allowed: NOTES, window, scope, longSide: 100 }
    expect(whyOf(await desktop.shot(TENANT, 's', input))).toBe(why)
  })
})

describe('asking for the permissions of the system', () => {
  it('goes to the person once, and says what is still missing', async () => {
    const { paper, desktop } = world()
    paper.readiness = { kind: 'ready', missing: ['accessibility'] }
    paper.personGives = false
    expect(valueOf(await desktop.guide(TENANT, ['accessibility'])).missing).toEqual([
      'accessibility',
    ])
    paper.personGives = true
    expect(valueOf(await desktop.guide(TENANT, ['accessibility'])).missing).toEqual([])
    expect(paper.asked).toEqual(['guide accessibility', 'guide accessibility'])
    expect(whyOf(await desktop.guide('other', ['accessibility']))).toBe('away')
  })
})

describe('the words of a window', () => {
  it('are found as a person types them, whatever signs the application writes them with', async () => {
    const elements = [
      seen('a', 'static text', '\u200E7,896'),
      seen('b', 'static text', 'your Apple\u00A0Account'),
      seen('c', 'static text', 'Wi\u2011Fi'),
    ]
    const app = { ...notes(), windows: [{ id: '7', title: 'Plan', elements }] }
    const { desktop, open } = world([app])
    const { window } = valueOf(await open()).window
    for (const [query, id] of [
      ['7,896', 'a'],
      ['apple account', 'b'],
      ['Wi-Fi', 'c'],
    ] as const) {
      const input = { allowed: NOTES, window, query, role: null }
      const { items } = valueOf(await desktop.find(TENANT, 's', input))
      expect(items.map(({ ref }) => ref)).toEqual([`${window}:${id}`])
    }
  })

  it('are not where its scroll bars stand: a window of those alone has nothing to read', async () => {
    const elements = [seen('a', 'scroll bar', '', '0.5')]
    const app = { ...notes(), windows: [{ id: '7', title: 'Plan', elements }] }
    const { open } = world([app])
    expect(valueOf(await open())).toMatchObject({ reading: 'none', outline: [] })
  })
})

describe('whose desktop it is', () => {
  const askedOf = (...lists: readonly (readonly string[])[]) => {
    let at = 0
    return async () => lists[Math.min(at++, lists.length - 1)]!
  }

  it('is the tenant the deployment names, whoever else there is', async () => {
    expect(await desktopOwner('b', askedOf(['a', 'b']))()).toBe('b')
  })

  it('is the only one there is, and stays that one when others come', async () => {
    const owner = desktopOwner(undefined, askedOf([], ['a'], ['a', 'b']))
    expect([await owner(), await owner(), await owner()]).toEqual([undefined, 'a', 'a'])
  })

  it('is nobody among several', async () => {
    const owner = desktopOwner(undefined, askedOf(['a', 'b']))
    expect(await owner()).toBeUndefined()
    const eyes = scriptedEyes(scriptedDesktop([notes()]))
    const desktop = new Desktop({ eyes, owner, ...FREE, now: () => '', mark: 'm' })
    expect(whyOf(await desktop.apps('a'))).toBe('away')
  })
})

describe('the applications', () => {
  it('are listed with whether they run, without this product itself and the frames of the system that ask for a password', async () => {
    const apps = [
      notes(),
      { ...notes(), facts: appFacts('Idle'), run: null },
      { ...notes(), facts: appFacts('Omne', { ours: true }) },
      { ...notes(), facts: appFacts('Agent', { part: 'authorization' }) },
    ]
    const { paper, desktop } = world(apps)
    expect(valueOf(await desktop.apps(TENANT)).map(({ name, running }) => [name, running])).toEqual(
      [
        ['Notes', true],
        ['Idle', false],
      ],
    )
    expect(valueOf(await desktop.identify(TENANT, 'Notes')).running).toBe(true)
    expect(valueOf(await desktop.identify(TENANT, 'Idle')).running).toBe(false)
    expect(paper.asked).toEqual([])
    expect(whyOf(await desktop.identify(TENANT, 'Nobody'))).toBe('no-such-app')
  })

  it('go by their key when two have one name, and at most five near names are told', async () => {
    const twins = ['a', 'b'].map(key => ({ ...notes(), facts: appFacts('Notes', { key }) }))
    const many = [1, 2, 3, 4, 5, 6].map(at => ({ ...notes(), facts: appFacts(`Paint ${at}`) }))
    const { desktop } = world([...twins, ...many])
    expect(valueOf(await desktop.identify(TENANT, 'b')).key).toBe('b')
    expect(await desktop.identify(TENANT, 'paint')).toMatchObject({
      refusal: { why: 'no-such-app', near: { length: 5 } },
    })
  })

  it('are off limits one by one when they are listed one by one', async () => {
    const { desktop, given } = world([notes(), { ...notes(), facts: appFacts('Idle') }])
    given.push({ what: { app: 'key.idle' }, by: 'assembly', words: 'no' })
    expect(whyOf(await desktop.identify(TENANT, 'Idle'))).toBe('off-limits')
    expect(whyOf(await desktop.identify(TENANT, 'Notes'))).toBe('given')
  })

  it('that open web addresses have no site while they do not run or show no window', async () => {
    const facts = appFacts('Surf', { opensWebAddresses: true })
    for (const run of [null, 'surf#1']) {
      const { paper, desktop } = world([{ facts, run, windows: [] }])
      expect(valueOf(await desktop.identify(TENANT, 'Surf')).site).toBeNull()
      expect(paper.asked).toEqual([])
    }
  })

  it('that do not start, or went while they were asked, show no window', async () => {
    const { paper, desktop } = world([{ ...notes(), run: null }])
    const eyes = { ...scriptedEyes(paper), start: async () => 'failed' as const }
    const owner = async () => TENANT
    const failing = new Desktop({ eyes, owner, ...FREE, now: () => '', mark: 'm' })
    const input = { allowed: NOTES, window: null }
    expect(whyOf(await failing.open(TENANT, 's', input))).toBe('no-window')
    const going = { ...scriptedEyes(paper), windows: async () => 'gone' as const }
    const gone = new Desktop({ eyes: going, owner, ...FREE, now: () => '', mark: 'm' })
    expect(whyOf(await gone.open(TENANT, 's', input))).toBe('no-window')
    expect(whyOf(await desktop.open(TENANT, 's', { ...input, window: 'w9' }))).toBe('closed')
  })
})

describe('the windows a scope holds', () => {
  const several = (count: number) => {
    const [window] = notes().windows
    const windows = Array.from({ length: count }, (_, at) => ({ ...window!, id: `${at}` }))
    return { ...notes(), windows }
  }
  const refs = async (open: ReturnType<typeof world>['open']) => {
    const answer = await open()
    if (answer.kind !== 'refused' || answer.refusal.why !== 'many-windows') throw new Error()
    return answer.refusal.windows.map(({ window }) => window)
  }
  const held = async (desktop: Desktop, window: string) => {
    const input = { allowed: NOTES, window, query: '', role: null }
    return whyOf(await desktop.find(TENANT, 's', input)) === 'given'
  }

  it('keep their names however often they are asked for, and are let go one by one', async () => {
    const { desktop, open } = world([several(2)])
    const [first, second] = await refs(open)
    expect(await refs(open)).toEqual([first, second])
    expect(valueOf(await open(NOTES, second!)).window.window).toBe(second)
    expect(valueOf(await desktop.done(TENANT, 's', first!))).toEqual({ released: 1 })
    expect([await held(desktop, first!), await held(desktop, second!)]).toEqual([false, true])
  })

  it('are as many as the policy says: the one held longest goes for a new one', async () => {
    const { desktop, open } = world([several(3)], { windows: 2 })
    const all = await refs(open)
    expect(new Set(all).size).toBe(3)
    const still = []
    for (const window of all) still.push(await held(desktop, window))
    expect(still).toEqual([false, true, true])
  })

  it('answer only for their own elements', async () => {
    const { desktop, open } = world([several(2)])
    const [first, second] = await refs(open)
    const input = { allowed: NOTES, window: first!, scope: `${second}:a` }
    const read = await desktop.read(TENANT, 's', { ...input, what: 'text', cursor: null })
    const shot = await desktop.shot(TENANT, 's', { ...input, longSide: 100 })
    expect([whyOf(read), whyOf(shot)]).toEqual(['stale', 'stale'])
  })

  it('cannot be looked at in any way without the permission that shows their structure', async () => {
    const { paper, desktop, open } = world([notes()], { readChars: 4 })
    const { window } = valueOf(await open()).window
    const input = { allowed: NOTES, window }
    const reading = { ...input, what: 'text', scope: null } as const
    const { cursor } = valueOf(await desktop.read(TENANT, 's', { ...reading, cursor: null }))
    paper.readiness = { kind: 'ready', missing: ['accessibility'] }
    const answers = [
      await open(),
      await desktop.find(TENANT, 's', { ...input, query: '', role: null }),
      await desktop.read(TENANT, 's', { ...reading, cursor: null }),
      await desktop.read(TENANT, 's', { ...reading, cursor }),
      await desktop.shot(TENANT, 's', { ...input, scope: null, longSide: 100 }),
    ]
    expect(answers.map(whyOf)).toEqual(answers.map(() => 'needs-permission'))
  })
})

describe('what is told of a window', () => {
  const [sheet] = [
    {
      ...notes(),
      windows: [
        {
          id: '7',
          title: 'Plan',
          elements: [
            seen('a', 'heading', 'Plan'),
            { ...seen('b', 'field', 'City', 'Lisbon'), depth: 1, states: ['focused', 'disabled'] },
            seen('c', 'group', ''),
            seen('d', 'field', '', 'Porto'),
            seen('e', 'field', 'Same', 'Same'),
            seen('f', 'field', 'Empty', ''),
          ],
        },
      ],
    },
  ]
  const readAs = async (what: 'text' | 'structure') => {
    const { desktop, open } = world([sheet])
    const { window } = valueOf(await open()).window
    const input = { allowed: NOTES, window, what, scope: null, cursor: null }
    return valueOf(await desktop.read(TENANT, 's', input)).content.split('\n')
  }

  it('as text is each name with its value, once where they are the same', async () => {
    expect(await readAs('text')).toEqual(['Plan', 'City: Lisbon', 'Porto', 'Same', 'Empty'])
  })

  it('as structure is one element a line, set in by its depth', async () => {
    expect(await readAs('structure')).toEqual([
      'heading "Plan" ref=wm-1:a',
      '  field "City" ref=wm-1:b value="Lisbon" focused disabled',
      'group "" ref=wm-1:c',
      'field "" ref=wm-1:d value="Porto"',
      'field "Same" ref=wm-1:e value="Same"',
      'field "Empty" ref=wm-1:f value=""',
    ])
  })

  it('part by part says of every part whether the look saw all, and goes on only with what it began', async () => {
    const [window] = notes().windows
    const cut = { ...notes(), windows: [{ ...window!, complete: false }] }
    const { desktop, open } = world([cut], { readChars: 6 })
    const input = { allowed: NOTES, window: valueOf(await open()).window.window, scope: null }
    const read = (what: 'text' | 'structure', cursor: string | null) =>
      desktop.read(TENANT, 's', { ...input, what, cursor })
    const first = valueOf(await read('text', null))
    const second = valueOf(await read('text', first.cursor))
    expect([first.reading, second.reading]).toEqual(['partial', 'partial'])
    expect(whyOf(await read('structure', first.cursor))).toBe('stale')
  })

  it('at first is no more than the policy says, with how many more there are, and a picture no larger', async () => {
    const { paper, desktop, open } = world([sheet], { outline: 2, frameLongSide: 300 })
    const { outline, more, window } = valueOf(await open())
    expect([outline.map(({ name }) => name), more]).toEqual([['Plan', 'City'], 4])
    const input = { allowed: NOTES, window: window.window, scope: null }
    const wide = async (longSide: number) =>
      valueOf(await desktop.shot(TENANT, 's', { ...input, longSide })).image.width
    expect([await wide(200), await wide(5000)]).toEqual([200, 300])
    expect(paper.asked).toContain('picture 7')
  })
})
