import type { Allowed, Answer, Refusal } from '@omne-harness/computer-contract'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { Desktop, desktopOwner, type DesktopPolicy, type Exclusion } from '../src/index.ts'
import { appFacts, scriptedDesktop, scriptedEyes, seen, type ScriptedApp } from '../src/testing.ts'

const TENANT = 'mine'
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
  const listed: Exclusion[] = []
  const desktop = new Desktop({
    eyes: scriptedEyes(paper),
    owner: async () => TENANT,
    listed: () => listed,
    now: () => '2026-01-01T00:00:00Z',
    policy,
  })
  const open = (allowed = NOTES, window: string | null = null, scope = 's') =>
    desktop.open(TENANT, scope, { allowed, window })
  return { paper, desktop, listed, open }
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
    expect(paper.asked).toEqual(['look 7'])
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

describe('what a reference means', () => {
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
      expect(paper.asked).toEqual(['look 0', 'site 0'])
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
      expect(paper.asked).toEqual(['site 0', 'site 1'])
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

  it('obeys a list from the next call on, with the words that came with it', async () => {
    const { desktop, listed, open } = world()
    const { window } = valueOf(await open()).window
    listed.push({ what: { app: 'key.notes' }, by: 'tenant', words: 'Not this one.' })
    const answer = await desktop.shot(TENANT, 's', {
      allowed: NOTES,
      window,
      scope: null,
      longSide: 1,
    })
    expect(answer).toEqual({
      kind: 'refused',
      refusal: { why: 'off-limits', by: 'tenant', words: 'Not this one.' },
    })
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
    expect(valueOf(await open()).launch).toEqual({ cameForward: true })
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
    const desktop = new Desktop({ eyes, owner, listed: () => [], now: () => '' })
    expect(whyOf(await desktop.apps('a'))).toBe('away')
  })
})
