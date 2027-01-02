import { describe, expect, it } from 'vitest'
import { digestBytes } from '@omne-harness/assets'
import { callFailureText, type CallFailure } from '@omne-harness/tool-contract/provider'
import {
  ALICE,
  BUNDLE,
  DOCS_SETTINGS,
  NOTE,
  PLACED,
  bound,
  directoryOf,
  id,
  world,
  type World,
} from './world.ts'

const PILL = { category: 'bundle', name: 'pill-send', dir: 'plugins/pill-send' }
const lines = (...body: string[]) => body.join('\n')

async function holding(w: World, ...names: string[]) {
  const s = bound(w)
  for (const name of names)
    await s.text('publish', { id: `make-${name}`, category: 'note', name, data: { text: name } })
  return s
}

const CORRECT = 'did not run: one thing to correct. '
const NO_WORKFLOW = `${CORRECT}category: there is no such category now; it takes one of bundle, kit, note; you gave "workflow".`
const notHeld = (name: string) =>
  `${CORRECT}name: this tenant holds no note of that name; OmneExtensions list shows what it holds; you gave "${name}".`
const away = (what: string) =>
  `broke inside: ${what}. This is a fault of the tool, not of your call. Nothing was done.`
const SILENT = away('the asset services do not answer now')
const DENIED =
  'did not run: this session may not act for the tenant here. Nothing in this call changes that: take another way, or tell the person.'
const AGAIN =
  'whether it took effect is not known. Send the same call again, unchanged: what took effect is recalled, not done twice.'

describe('categories', () => {
  it('lists the categories registered now, saying when to use each, and how one is made', async () => {
    expect(await bound(world()).text('categories')).toBe(
      lines(
        'done OmneExtensions categories',
        'bundle   from a directory   包 — 一组成员。',
        'kit      not through here   套件 — 随部署安装。',
        'note     from a body        你要记下一段话，过后还要读到它时，做这一类。',
        '3 categories now.',
        'tree rev 7c1f.41',
      ),
    )
  })

  it('a category registered while running is one more line, with the tool unchanged', async () => {
    const w = world()
    const s = bound(w)
    const { layout: _directory, ...contract } = BUNDLE.contract
    const withdraw = w.categories.contribute({
      ...BUNDLE,
      contract: { ...contract, category: 'theme' },
      display: { title: '主题', summary: '一组颜色。' },
      point: 'themes.items',
    })
    const text = await s.text('categories')
    expect(text).toContain('\ntheme    from a body        主题 — 一组颜色。\n')
    expect(text).toContain('\n4 categories now.\n')
    withdraw()
    expect(await s.text('categories')).toContain('\n3 categories now.\n')
  })

  it('has no revision line when the revision cannot be read', async () => {
    const text = await bound(world({ revision: null })).text('categories')
    expect(text.split('\n').at(-1)).toBe('3 categories now.')
  })
})

describe('publish', () => {
  it('from a workspace directory: the receipt, then what is in effect now', async () => {
    expect(await bound(world()).text('publish', { id: 'p1', ...PILL })).toBe(
      lines(
        'done OmneExtensions publish',
        '{"id":"p1","category":"bundle","name":"pill-send","version":"sha256:v1","changed":true,"enabled":true,"recalled":false}',
        'in effect from now. Clients: 1 connected. OmneExtensions show says whether it loaded.',
        'Before you tell the person it is done, ask OmneExtensions show: each place in effect, and nothing that went wrong. While a client has not told yet it is not known; ask again in a moment.',
        'tree rev 7c1f.41',
      ),
    )
  })

  it('says so when what was published is held and another stands in its place', async () => {
    const blocked = {
      ...PLACED,
      clients: null,
      places: [
        { point: 'note.notes', key: 'a', standing: 'not in effect', says: 'blocked by official' },
      ],
    }
    const w = world({ placement: { of: async () => blocked } })
    const params = { id: 'n2', category: 'note', name: 'a', data: { text: 'hi' } }
    expect((await bound(w).text('publish', params)).split('\n')[2]).toBe(
      'held, and not in effect: blocked by official.',
    )
  })

  it('says so when it is held and its tools cannot be called, here and where it is shown', async () => {
    const hindered = { ...PLACED, clients: null, hindered: 'no place is left' }
    const s = bound(world({ placement: { of: async () => hindered } }))
    const params = { id: 'n3', category: 'note', name: 'a', data: { text: 'hi' } }
    const said = 'Its tools cannot be called now: no place is left.'
    expect((await s.text('publish', params)).split('\n')[2]).toBe(`in effect from now. ${said}`)
    expect(await s.text('show', { category: 'note', name: 'a' })).toContain(`\n${said}\n`)
  })

  it('from a body: the body is what the category judges', async () => {
    const w = world({ placement: { of: async () => ({ ...PLACED, clients: null }) } })
    const params = { id: 'n1', category: 'note', name: 'a', data: { text: 'hi' } }
    expect(await bound(w).text('publish', params)).toBe(
      lines(
        'done OmneExtensions publish',
        '{"id":"n1","category":"note","name":"a","version":"sha256:v1","changed":true,"enabled":true,"recalled":false}',
        'in effect from now.',
        'Before you tell the person it is done, ask OmneExtensions show: each place in effect, and nothing that went wrong. While a client has not told yet it is not known; ask again in a moment.',
        'tree rev 7c1f.41',
      ),
    )
  })

  it('the same id sent again is recalled: nothing changes, and it says so', async () => {
    const s = bound(world())
    await s.text('publish', { id: 'p1', ...PILL })
    expect(await s.text('publish', { id: 'p1', ...PILL })).toBe(
      lines(
        'done OmneExtensions publish',
        '{"id":"p1","category":"bundle","name":"pill-send","version":"sha256:v1","changed":false,"enabled":true,"recalled":true}',
        'tree rev 7c1f.41',
      ),
    )
  })

  it('the same id with another input is a conflict that says to use a new id', async () => {
    const s = bound(world())
    await s.text('publish', { id: 'p1', ...PILL })
    const failure = await s.failure('publish', { id: 'p1', ...PILL, name: 'other' })
    expect(failure).toBe(
      'OmneExtensions publish did not run: one thing to correct. id: another input has it already; use a new one. OmneExtensions result says what it did; you gave "p1".',
    )
  })

  it('a category that is not made through here says so', async () => {
    const failure = await bound(world()).failure('publish', {
      id: 'k1',
      category: 'kit',
      name: 'k',
      data: { text: 'x' },
    })
    expect(failure).toBe(
      'OmneExtensions publish did not run: a kit is not made through here. Sending it again will not help. Instead: OmneExtensions categories says how each is made.',
    )
  })

  it.each([
    [
      'irreplaceable-official: bundle pill-send is held on the official layer and cannot be replaced; nothing was published; publish it under another name',
      'irreplaceable-official: bundle pill-send is held on the official layer and cannot be replaced; nothing was published; publish it under another name',
    ],
    [
      'held-by-deployment',
      'bundle pill-send came with the deployment, and nothing takes its place',
    ],
  ])(
    'a name the deployment holds: the refusal says so and how to go on: %s',
    async (reason, why) => {
      const w = world()
      const refusing = {
        ...w,
        publishing: {
          ...w.publishing,
          publish: async () => ({ kind: 'invalid', reason }) as const,
        },
      }
      expect(
        await bound(refusing).failure('publish', {
          id: 'p1',
          category: 'bundle',
          name: 'pill-send',
          dir: 'plugins/pill-send',
        }),
      ).toBe(
        `OmneExtensions publish did not run: ${why}. Sending it again will not help. Instead: publish it under another name.`,
      )
    },
  )

  it('a category that is not there now: the receipt names the categories that are', async () => {
    const failure = await bound(world()).failure('publish', {
      id: 'w1',
      category: 'workflow',
      name: 'x',
      dir: 'plugins/pill-send',
    })
    expect(failure).toBe(`OmneExtensions publish ${NO_WORKFLOW}`)
  })

  it.each([
    [
      'the body',
      { id: 'n1', category: 'note', name: 'a', data: { title: 'no text' } },
      'the category note refused it. Its words: category note says: a note needs a text.',
    ],
    [
      'the directory',
      { id: 'b1', category: 'bundle', name: 'broken', dir: 'plugins/broken' },
      'the category bundle refused it. Its words: bundle.json: client.members[0].point "shell.token" is not a point now. How a bundle is written: OmneExtensions help with name publish and category bundle.',
    ],
  ])(
    'a refusal of the category over %s is carried as the category wrote it',
    async (_, params, text) => {
      const w = world()
      expect(await bound(w).failure('publish', params)).toBe(`OmneExtensions publish: ${text}`)
      expect(w.holdings.size).toBe(0)
    },
  )

  it.each([
    [
      'a body into a directory category',
      { category: 'bundle', name: 'b', data: { text: 'x' } },
      'data: a bundle is made from a directory: write it in the workspace and give dir in its place.',
    ],
    [
      'a directory into a body category',
      { category: 'note', name: 'n', dir: 'plugins/pill-send' },
      'dir: a note is made from a body: give data in its place.',
    ],
    [
      'neither',
      { category: 'note', name: 'n' },
      'the arguments: give dir or data, one of the two: what is published.',
    ],
    [
      'both',
      { category: 'note', name: 'n', dir: 'plugins/pill-send', data: {} },
      'the arguments: give dir or data, one of the two: what is published.',
    ],
    [
      'a directory that is not there',
      { category: 'bundle', name: 'b', dir: 'plugins/none' },
      'dir: it is not a directory; you gave "plugins/none".',
    ],
  ])('%s is invalid', async (_, params, text) => {
    expect(await bound(world()).failure('publish', { id: 'x1', ...params })).toBe(
      `OmneExtensions publish ${CORRECT}${text}`,
    )
  })

  it('a directory the files of the call do not reach is denied, and says whose setting it is', async () => {
    const asked = { id: 'x1', category: 'bundle', name: 'b', dir: '/elsewhere/skin' }
    expect(await bound(world()).failure('publish', asked)).toBe(
      'OmneExtensions publish did not run: dir "/elsewhere/skin" is outside the workspace of this session, and the setting for files outside the workspace keeps this call from reading there. Give a directory inside the workspace; the setting is for the person to change.',
    )
  })

  it('a workspace that cannot be read is unavailable, and nothing was published', async () => {
    const w = world()
    const failure = await bound(w).failure('publish', { id: 'f1', ...PILL, dir: 'plugins/far' })
    expect(failure).toBe(`OmneExtensions publish ${away('the workspace cannot be read now')}`)
    expect(w.writes()).toEqual([])
  })

  it.each(['unknown', 'throws'] as const)(
    'a publish the services answer %s is a failure that says to send the same again',
    async next => {
      const w = world()
      w.script.next = next
      const failure = await bound(w).failure('publish', { id: 'u1', ...PILL })
      expect(failure).toBe(`OmneExtensions publish: ${AGAIN}`)
    },
  )
})

describe('enable, disable and remove', () => {
  it('disable changes it, and says what comes back', async () => {
    const s = await holding(world(), 'a')
    expect(await s.text('disable', { id: 'd1', category: 'note', name: 'a' })).toBe(
      lines(
        'done OmneExtensions disable',
        '{"id":"d1","category":"note","name":"a","enabled":false,"changed":true,"recalled":false}',
        'no longer in effect. What it had replaced is back.',
        'tree rev 7c1f.41',
      ),
    )
  })

  it('a disable of what is disabled already changes nothing; its id sent again is recalled', async () => {
    const s = await holding(world(), 'a')
    await s.text('disable', { id: 'd1', category: 'note', name: 'a' })
    expect(await s.text('disable', { id: 'd2', category: 'note', name: 'a' })).toBe(
      lines(
        'done OmneExtensions disable',
        '{"id":"d2","category":"note","name":"a","enabled":false,"changed":false,"recalled":false}',
        'tree rev 7c1f.41',
      ),
    )
    expect(await s.text('disable', { id: 'd1', category: 'note', name: 'a' })).toContain(
      '{"id":"d1","category":"note","name":"a","enabled":false,"changed":false,"recalled":true}',
    )
    expect(await s.failure('enable', { id: 'd1', category: 'note', name: 'a' })).toContain(
      'id: another input has it already',
    )
  })

  it('enable and remove answer in the same form', async () => {
    const s = await holding(world(), 'a')
    await s.text('disable', { id: 'd1', category: 'note', name: 'a' })
    expect(await s.text('enable', { id: 'e1', category: 'note', name: 'a' })).toBe(
      lines(
        'done OmneExtensions enable',
        '{"id":"e1","category":"note","name":"a","enabled":true,"changed":true,"recalled":false}',
        'in effect from now.',
        'Before you tell the person it is done, ask OmneExtensions show: each place in effect, and nothing that went wrong. While a client has not told yet it is not known; ask again in a moment.',
        'tree rev 7c1f.41',
      ),
    )
    expect(await s.text('remove', { id: 'r1', category: 'note', name: 'a' })).toBe(
      lines(
        'done OmneExtensions remove',
        '{"id":"r1","category":"note","name":"a","changed":true,"recalled":false}',
        'removed; no longer in effect.',
        'tree rev 7c1f.41',
      ),
    )
  })

  it.each(['enable', 'disable', 'remove'])('%s of a name not held says so', async command => {
    const w = world()
    const s = await holding(w, 'a')
    expect(await s.failure(command, { id: 'x1', category: 'note', name: 'b' })).toBe(
      `OmneExtensions ${command} ${notHeld('b')}`,
    )
    expect(w.writes().map(call => call.method)).toEqual(['publish'])
  })

  it('a disable whose result is not known is a failure, and result recalls what it did', async () => {
    const w = world()
    const s = await holding(w, 'a')
    w.script.next = 'unknown'
    expect(await s.failure('disable', { id: 'd1', category: 'note', name: 'a' })).toBe(
      `OmneExtensions disable: ${AGAIN}`,
    )
    expect(await s.text('result', { id: 'd1' })).toContain(
      '{"id":"d1","command":"disable","category":"note","name":"a","enabled":false,"changed":true,"recalled":true}',
    )
  })

  it('a change that lost a race is a conflict that says to read again', async () => {
    const w = world()
    const s = await holding(w, 'a')
    w.script.next = 'conflict'
    expect(await s.failure('remove', { id: 'r1', category: 'note', name: 'a' })).toBe(
      'OmneExtensions remove changed nothing: note a changed while this ran; a new try takes a new id. Read it again with OmneExtensions show, then decide.',
    )
  })
})

describe('result', () => {
  it('recalls a publish and a disable by their ids, and says when nothing was done under an id', async () => {
    const s = bound(world())
    await s.text('publish', { id: 'p1', ...PILL })
    await s.text('disable', { id: 'd1', category: 'bundle', name: 'pill-send' })
    expect(await s.text('result', { id: 'p1' })).toBe(
      lines(
        'done OmneExtensions result',
        '{"id":"p1","command":"publish","category":"bundle","name":"pill-send","version":"sha256:v1","changed":true,"recalled":true}',
        'tree rev 7c1f.41',
      ),
    )
    expect(await s.text('result', { id: 'd1' })).toContain(
      '{"id":"d1","command":"disable","category":"bundle","name":"pill-send","enabled":false,"changed":true,"recalled":true}',
    )
    expect(await s.text('result', { id: 'never' })).toBe(
      lines(
        'done OmneExtensions result',
        'nothing was done under the id "never" for this tenant.',
        'tree rev 7c1f.41',
      ),
    )
  })
})

describe('list', () => {
  it('each held one with its version and whether it is enabled, then how many', async () => {
    const s = await holding(world(), 'a', 'b', 'c')
    await s.text('disable', { id: 'd1', category: 'note', name: 'b' })
    expect(await s.text('list', { category: 'note' })).toBe(
      lines(
        'done OmneExtensions list',
        'a   sha256:v1   enabled    held by this tenant',
        'b   sha256:v2   disabled   held by this tenant',
        'c   sha256:v3   enabled    held by this tenant',
        '3 in all.',
        'tree rev 7c1f.41',
      ),
    )
    expect(await s.text('list', { category: 'note', limit: 2 })).toContain(
      '\nb   sha256:v2   disabled   held by this tenant\n2 shown; more after them: give after="b".\n',
    )
    expect(await s.text('list', { category: 'note', after: 'b' })).toContain(
      '\nc   sha256:v3   enabled   held by this tenant\n1 in all.\n',
    )
  })

  it('a category not there now names the ones that are', async () => {
    expect(await bound(world()).failure('list', { category: 'workflow' })).toBe(
      `OmneExtensions list ${NO_WORKFLOW}`,
    )
  })
})

describe('impact', () => {
  const CHANGES = {
    kind: 'changes',
    lines: [
      {
        mark: '+',
        of: null,
        point: 'shell.part-style',
        key: 'session.composer.send',
        says: '→ in effect; shadows built-in',
      },
    ],
    loads: 'loads on: client. Server: nothing to load.',
    advice: null,
  } as const

  it('of a directory not yet published: what would appear, and nothing else', async () => {
    const w = world({ impact: { of: async () => CHANGES } })
    const asked: unknown[] = []
    w.impact = { of: async input => (asked.push(input), CHANGES) }
    expect(await bound(w).text('impact', { category: 'bundle', dir: 'plugins/pill-send' })).toBe(
      lines(
        'done OmneExtensions impact',
        'bundle pill-send (not published), publish:',
        '  + shell.part-style「session.composer.send」   → in effect; shadows built-in',
        'nothing else changes.',
        'loads on: client. Server: nothing to load.',
        'tree rev 7c1f.41',
      ),
    )
    expect(asked).toMatchObject([
      {
        tenant: 'tenant-a',
        capability: id('bundle', 'pill-send'),
        change: 'publish',
        content: { kind: 'directory' },
      },
    ])
    expect(w.writes()).toEqual([])
  })

  it.each(['publish', 'enable', 'disable', 'remove'] as const)(
    'of a held one, %s: conflicts and changes of state, and the advice',
    async change => {
      const w = world()
      const s = bound(w)
      await s.text('publish', { id: 'p1', ...PILL })
      const asked: { change: string; content?: unknown }[] = []
      w.impact = {
        async of(input) {
          asked.push(input)
          return {
            kind: 'changes',
            lines: [
              {
                mark: '!',
                of: null,
                point: 'shell.part-style',
                key: 'session.composer.send',
                says: '→ conflict with bundle round-buttons (same tenant).',
              },
              {
                mark: '~',
                of: 'round-buttons',
                point: 'shell.part-style',
                key: 'session.composer.send',
                says: 'in effect → conflict',
              },
            ],
            loads: null,
            advice: 'Disable round-buttons first, or leave this member out.',
          }
        },
      }
      const params = change === 'publish' ? PILL : { category: 'bundle', name: 'pill-send', change }
      expect(await s.text('impact', params)).toBe(
        lines(
          'done OmneExtensions impact',
          `bundle pill-send (published), ${change}:`,
          '  ! shell.part-style「session.composer.send」   → conflict with bundle round-buttons (same tenant).',
          '  ~ round-buttons: shell.part-style「session.composer.send」   in effect → conflict',
          'Disable round-buttons first, or leave this member out.',
          'tree rev 7c1f.41',
        ),
      )
      expect(asked.map(input => [input.change, input.content === undefined])).toEqual([
        [change, change !== 'publish'],
      ])
    },
  )

  it('a port that cannot answer makes the impact a failure', async () => {
    const w = world({
      impact: { of: async () => ({ kind: 'unavailable', reason: 'no client is connected' }) },
    })
    expect(await bound(w).failure('impact', { category: 'bundle', dir: 'plugins/pill-send' })).toBe(
      'OmneExtensions impact: the category bundle refused it. Its words: no client is connected. How a bundle is written: OmneExtensions help with name publish and category bundle.',
    )
  })

  it('a publish the category refuses says the reason as the category wrote it, then where its layout is said', async () => {
    const s = bound(world())
    const refused = await s.failure('publish', {
      id: 'b9',
      category: 'bundle',
      name: 'broken',
      dir: 'plugins/broken',
    })
    expect(refused).toMatch(
      /\. How a bundle is written: OmneExtensions help with name publish and category bundle\.$/u,
    )
  })

  it('does not point to a layout for a held one, nor for a category whose owner gives none', async () => {
    const w = world({
      impact: { of: async () => ({ kind: 'unavailable', reason: 'not now' }) },
    })
    const s = bound(w)
    await s.text('publish', { id: 'n1', category: 'note', name: 'a', data: { text: 'x' } })
    const asked = { category: 'note', name: 'a', change: 'disable' }
    expect(await s.failure('impact', asked)).toBe(
      `OmneExtensions impact ${away('the impact cannot be read now: not now')}`,
    )
  })

  it.each([
    [
      { category: 'note' },
      `${CORRECT}the arguments: give dir for a directory not yet published, or name for a held one.`,
    ],
    [
      { category: 'note', name: 'a' },
      'did not run: a note is made from a body, so there is nothing to read before it is published. Sending it again will not help. Instead: publish it with data; the person is asked first when the category asks.',
    ],
    [
      { category: 'bundle', name: 'a' },
      `${CORRECT}dir: it is missing; it takes the directory that would be published.`,
    ],
    [
      { category: 'bundle', dir: 'plugins/pill-send', change: 'remove' },
      `${CORRECT}dir: leave it out: remove is asked by the name of a held one; you gave "plugins/pill-send".`,
    ],
    [{ category: 'note', name: 'b', change: 'disable' }, notHeld('b')],
  ])('%j is refused', async (params, text) => {
    expect(await bound(world()).failure('impact', params)).toBe(`OmneExtensions impact ${text}`)
  })
})

describe('show', () => {
  async function shown(placed: World['placement']) {
    const w = world({ placement: placed })
    const s = bound(w)
    w.placement = { of: async () => PLACED }
    await s.text('publish', { id: 'p1', ...PILL })
    w.placement = placed
    return s.text('show', { category: 'bundle', name: 'pill-send' })
  }
  const HEAD = [
    'done OmneExtensions show',
    'bundle pill-send   sha256:v1   enabled   held by this tenant',
    'pill-send 的简介。',
  ]

  it('what it places, how each connected client loaded it, and its files', async () => {
    expect(await shown({ of: async () => PLACED })).toBe(
      lines(
        ...HEAD,
        'places:',
        '  shell.part-style「session.composer.send」   [in effect]   shadows built-in',
        'clients:',
        '  desktop, connected   loaded',
        'source: this held version, 2 files (11 bytes): bundle.json, a.js',
        'to change it: export it to a directory, edit there, publish from that directory.',
        'tree rev 7c1f.41',
      ),
    )
  })

  it('no client connected is said; no client tree at all is not shown', async () => {
    expect(await shown({ of: async () => ({ ...PLACED, clients: [] }) })).toContain(
      '\nclients:\n  none connected\nsource:',
    )
    const none = await shown({
      of: async () => ({
        ...PLACED,
        clients: null,
        advice: 'Fix the file and publish again, or disable it.',
      }),
    })
    expect(none).not.toContain('clients:')
    expect(none).toContain(
      'shadows built-in\nFix the file and publish again, or disable it.\nsource:',
    )
  })

  it('a placement that cannot be read says so on its line, and the rest still shows', async () => {
    expect(
      await shown({ of: async () => ({ kind: 'unavailable', reason: 'the trees are not read' }) }),
    ).toBe(
      lines(
        ...HEAD,
        'places: cannot be read now: the trees are not read',
        'source: this held version, 2 files (11 bytes): bundle.json, a.js',
        'to change it: export it to a directory, edit there, publish from that directory.',
        'tree rev 7c1f.41',
      ),
    )
  })

  async function shownNote(w: World, data: unknown) {
    const s = bound(w)
    await s.text('publish', { id: 'p1', category: 'note', name: 'n', data })
    const text = await s.text('show', { category: 'note', name: 'n' })
    return text.slice(text.indexOf('\nsource:') + 1)
  }

  it('the facts of its summary are under the summary, one a line', async () => {
    const w = world()
    const s = bound(w)
    await s.text('publish', { id: 'p1', category: 'note', name: 'facts', data: { text: 'hi' } })
    expect(await s.text('show', { category: 'note', name: 'facts' })).toContain(
      'facts 的简介。\n  位置: 执行开始\n  干预力: 观察\n',
    )
  })

  it('a body short enough is printed as its source, with how to change it', async () => {
    expect(await shownNote(world(), { text: 'hi' })).toBe(
      lines(
        'source: this held version, a body of 13 bytes:',
        '{"text":"hi"}',
        'to change it: publish a new body as data.',
        'tree rev 7c1f.41',
      ),
    )
  })

  it('a body too long to print says so and points to export', async () => {
    expect(await shownNote(world(), { text: 'x'.repeat(5000) })).toBe(
      lines(
        'source: this held version, a body of 5011 bytes, too long to print here.',
        'to read or change it: export it to a directory.',
        'tree rev 7c1f.41',
      ),
    )
  })

  it('one installed with the deployment says it cannot be changed in place, before how to change it', async () => {
    const w = world()
    w.official.add('note/n')
    const said = await shownNote(w, { text: 'hi' })
    expect(said).toContain(
      '{"text":"hi"}\nit is installed with the deployment and cannot be changed in place.\nto change it: publish a new body as data.\n',
    )
  })

  it('one of a category that is not made through here says it cannot be changed with this tool', async () => {
    const w = world()
    w.holdings.set('kit/base', {
      ref: 'held-kit',
      capability: id('kit', 'base'),
      version: 'sha256:k1',
      enabled: true,
      removed: false,
      body: { kind: 'object', entries: [] },
    })
    w.official.add('kit/base')
    const text = await bound(w).text('show', { category: 'kit', name: 'base' })
    expect(text).toContain(
      'it is installed with the deployment and cannot be changed in place.\nthis category is not made through here: it cannot be changed with this tool.\n',
    )
    expect(text).not.toContain('to change it')
  })

  it('a name not held says so', async () => {
    expect(await bound(world()).failure('show', { category: 'note', name: 'a' })).toBe(
      `OmneExtensions show ${notHeld('a')}`,
    )
  })
})

describe('the acting tenant', () => {
  it('every service call carries the tenant and principal of the call, never a value from the model', async () => {
    const w = world()
    const s = bound(w)
    await s.text('publish', { id: 'p1', ...PILL })
    await s.text('disable', { id: 'd1', category: 'bundle', name: 'pill-send' })
    await s.text('enable', { id: 'e1', category: 'bundle', name: 'pill-send' })
    await s.text('remove', { id: 'r1', category: 'bundle', name: 'pill-send' })
    await s.text('list', { category: 'bundle' })
    await s.text('result', { id: 'p1' })
    expect(w.writes().map(call => call.method)).toEqual([
      'publish',
      'setEnabled',
      'setEnabled',
      'remove',
    ])
    for (const call of w.calls)
      expect([call.tenant, call.principal]).toEqual([ALICE.tenant, ALICE.principal])
  })
})

describe('when the assets cannot be had', () => {
  const CALLS: readonly [string, object][] = [
    ['categories', {}],
    ['list', { category: 'note' }],
    ['show', { category: 'note', name: 'a' }],
    ['export', { category: 'note', name: 'a', dir: 'work/a' }],
    ['impact', { category: 'bundle', dir: 'plugins/pill-send' }],
    ['publish', { id: 'p1', ...PILL }],
    ['enable', { id: 'e1', category: 'note', name: 'a' }],
    ['disable', { id: 'd1', category: 'note', name: 'a' }],
    ['remove', { id: 'r1', category: 'note', name: 'a' }],
    ['result', { id: 'p1' }],
    ['help', { name: 'publish', category: 'note' }],
  ]

  it.each(['absent', 'throws'] as const)(
    'faces %s: every command fails, and nothing is written',
    async faces => {
      const w = world({ faces })
      const s = bound(w)
      for (const [command, params] of CALLS)
        expect(await s.failure(command, params)).toBe(`OmneExtensions ${command} ${SILENT}`)
      expect(w.calls).toEqual([])
    },
  )
})

describe('export', () => {
  const EXPORT = { category: 'bundle', name: 'pill-send', dir: 'work/pill' }
  async function held(w: World = world()) {
    const s = bound(w)
    await s.text('publish', { id: 'p1', ...PILL })
    return s
  }

  it('writes the held files into a new directory, names them, and says what to do next', async () => {
    const w = world()
    const s = await held(w)
    expect(await s.text('export', EXPORT)).toBe(
      lines(
        'done OmneExtensions export bundle pill-send',
        'sha256:v1   wrote 2 files (11 bytes) to work/pill',
        'files: bundle.json, a.js',
        'Edit them there, then: impact with dir work/pill, then publish from it.',
        'tree rev 7c1f.41',
      ),
    )
    expect(w.placeAsked.map(asked => asked.dir)).toEqual(['work/pill'])
    expect(w.writes().map(call => call.method)).toEqual(['publish'])
  })

  it('a data one is written as body.json: its JSON text and one newline', async () => {
    const w = world()
    const s = bound(w)
    await s.text('publish', { id: 'p1', category: 'note', name: 'n', data: { text: 'hi' } })
    expect(await s.text('export', { category: 'note', name: 'n', dir: 'work/n' })).toBe(
      lines(
        'done OmneExtensions export note n',
        'sha256:v1   wrote 1 file (14 bytes) to work/n',
        'files: body.json',
        'Edit body.json there, then publish its content as data.',
        'tree rev 7c1f.41',
      ),
    )
    const from = w.placeAsked[0]?.from
    const manifest = await from?.manifest()
    if (manifest === undefined || !('ok' in manifest)) throw new Error('manifest')
    const text = '{"text":"hi"}\n'
    const digest = digestBytes(new TextEncoder().encode(text))
    expect(manifest.ok.entries).toEqual([{ path: 'body.json', bytes: 14, digest }])
    const opened = await from?.open('body.json', digest)
    if (opened === undefined || !('ok' in opened)) throw new Error('open')
    expect(new TextDecoder().decode(opened.ok)).toBe(text)
  })

  it('names twenty files at most, then how many more', async () => {
    const w = world()
    const s = await held(w)
    const many = Object.fromEntries(Array.from({ length: 22 }, (_, n) => [`f${n}.js`, 'x']))
    w.filesOver.answer = async () => ({
      kind: 'files',
      version: 'sha256:v1',
      from: directoryOf(many),
    })
    const text = await s.text('export', EXPORT)
    const names = Array.from({ length: 20 }, (_, n) => `f${n}.js`).join(', ')
    expect(text).toContain(`\nfiles: ${names}, and 2 more\n`)
    expect(text).toContain('wrote 22 files (22 bytes)')
  })

  it('a directory that holds exactly this version already: nothing was written, and it says so', async () => {
    const w = world({ place: async () => ({ kind: 'same' }) })
    const s = await held(w)
    expect(await s.text('export', EXPORT)).toBe(
      lines(
        'done OmneExtensions export bundle pill-send',
        'work/pill already holds exactly version sha256:v1; nothing was written.',
        'tree rev 7c1f.41',
      ),
    )
  })

  it.each([
    [[], 0, 'a.js'],
    [['notes.md'], 3, 'a.js, notes.md and 3 more'],
  ])('a directory with other content says where it differs', async (more, count, named) => {
    const paths = ['a.js', ...more]
    const w = world({ place: async () => ({ kind: 'differs', paths, more: count }) })
    const s = await held(w)
    expect(await s.failure('export', EXPORT)).toBe(
      `OmneExtensions export ${CORRECT}dir: it is not empty and differs from the held version in ${named}; give a directory that does not exist yet, or, if this one is the newer work, ask impact with it and publish it; you gave "work/pill".`,
    )
  })

  it('a path that is no place for a directory is invalid', async () => {
    const s = await held(world({ place: async () => ({ kind: 'absent' }) }))
    expect(await s.failure('export', EXPORT)).toBe(
      `OmneExtensions export ${CORRECT}dir: it is not a place for a directory; you gave "work/pill".`,
    )
  })

  it('a place the files of the call may not write is denied, and says whose setting it is', async () => {
    const s = await held(world({ place: async () => ({ kind: 'outside' }) }))
    expect(await s.failure('export', EXPORT)).toBe(
      'OmneExtensions export did not run: dir "work/pill" is outside the workspace of this session, and the setting for files outside the workspace keeps this call from writing there. Give a directory inside the workspace; the setting is for the person to change.',
    )
  })

  it.each([
    ['answers unavailable', async () => ({ kind: 'unavailable' as const })],
    [
      'throws',
      async (): Promise<never> => {
        throw new Error('the disk went away')
      },
    ],
  ])('a workspace that %s: unavailable, nothing was written', async (_, place) => {
    const s = await held(world({ place }))
    expect(await s.failure('export', EXPORT)).toBe(
      `OmneExtensions export ${away('the workspace cannot be written now')}`,
    )
  })

  it('held files whose list cannot be read: unavailable, and nothing is placed', async () => {
    const w = world()
    const s = await held(w)
    w.filesOver.answer = async () => ({
      kind: 'files',
      version: 'sha256:v1',
      from: {
        manifest: async () => ({ failure: 'unavailable' }),
        open: async () => ({ failure: 'unavailable' }),
      },
    })
    expect(await s.failure('export', EXPORT)).toBe(
      `OmneExtensions export ${away('the held files cannot be read now')}`,
    )
    expect(w.placeAsked).toEqual([])
  })

  it('a name not held says so, and nothing is placed', async () => {
    const w = world()
    expect(await bound(w).failure('export', { category: 'note', name: 'a', dir: 'w' })).toBe(
      `OmneExtensions export ${notHeld('a')}`,
    )
    expect(w.placeAsked).toEqual([])
  })

  it('a category not there now names the ones that are', async () => {
    expect(
      await bound(world()).failure('export', { category: 'plugin', name: 'a', dir: 'w' }),
    ).toContain('it takes one of bundle, kit, note; you gave "plugin".')
  })

  it.each([
    ['denied', async () => ({ kind: 'denied' as const }), DENIED],
    ['unavailable', async () => ({ kind: 'unavailable' as const }), SILENT],
    [
      'a throw',
      async (): Promise<never> => {
        throw new Error('read failed')
      },
      SILENT,
    ],
  ])('files that answer %s fail as the other reads do', async (_, answer, text) => {
    const w = world()
    w.filesOver.answer = answer
    expect(await bound(w).failure('export', EXPORT)).toBe(`OmneExtensions export ${text}`)
    expect(w.placeAsked).toEqual([])
  })

  it('exports a plugin exemplar when the tenant holds no plugin of that name', async () => {
    const w = world({
      exemplars: new Map([
        [
          'sample-plugin',
          directoryOf({ 'plugin.json': '{"schema":1,"name":"sample-plugin","summary":"s"}' }),
        ],
      ]),
    })
    w.categories.contribute({
      contract: { ...BUNDLE.contract, category: 'plugin' },
      display: { title: '插件', summary: '插件' },
      point: 'plugin.plugins',
    })
    const out = await bound(w).text('export', {
      category: 'plugin',
      name: 'sample-plugin',
      dir: 'work/sample-plugin',
    })
    expect(out).toContain('exemplar   wrote 1 file')
    expect(w.placeAsked.map(p => p.dir)).toEqual(['work/sample-plugin'])
  })
})

const DOCS = { category: 'note', name: 'docs' }

/** A world where the tenant holds note docs with the five kinds of setting rows. */
function configuring(over: Partial<World['settings']> = {}) {
  const w = world()
  w.settings.items.set('note/docs', [...DOCS_SETTINGS])
  Object.assign(w.settings, over)
  return { w, s: bound(w) }
}

// AS-28: the agent reads the ordinary settings; of a secret only whether it is set; of a permission nothing.
describe('settings', () => {
  it('lists each ordinary setting with its value now, where it comes from and its type; a secret and a permission without what they hold', async () => {
    expect(await configuring().s.text('settings', DOCS)).toBe(
      lines(
        'done OmneExtensions settings note docs',
        'target          "https://docs.example/mcp"   set here                string',
        'program-calls   false                        default                 boolean',
        'region          "eu"                         from the organization   "eu"|"us"   cannot be written here: locked by the organization',
        'credential      secret                       set',
        'invoke          permission                   not read here',
        'configure writes or clears an ordinary setting. A secret or a permission is set by a person, on the page of note docs or on a card.',
        'tree rev 7c1f.41',
      ),
    )
  })

  it('one that is of an earlier version of the asset is listed as not in force, and is neither written nor cleared', async () => {
    const { w, s } = configuring()
    const item = { kind: 'unsettled', item: 'target', title: '地址', revision: '4' } as const
    w.settings.items.set('note/docs', [item])
    const why =
      '"地址" waits for what was set under an earlier version of the asset, which is not carried over yet'
    expect(await s.text('settings', DOCS)).toContain(`target   not in force   ${why}`)
    for (const change of [{ value: 'x' }, { clear: true }])
      expect(
        await s.failure('configure', { id: 'c9', ...DOCS, item: 'target', ...change }),
      ).toContain(`target is not in force: ${why}`)
    expect(w.settings.written).toEqual([])
  })

  it('says of a secret only whether it is set, or that this is not known', async () => {
    const { w, s } = configuring()
    const row = (configured: 'yes' | 'no' | 'unknown') =>
      ({ kind: 'secret', item: 'credential', title: '凭据', revision: '0', configured }) as const
    w.settings.items.set('note/docs', [row('no')])
    expect(await s.text('settings', DOCS)).toContain('credential   secret   not set\n')
    w.settings.items.set('note/docs', [row('unknown')])
    expect(await s.text('settings', DOCS)).toContain(
      'credential   secret   not known whether set\n',
    )
  })

  it('shows an ordinary setting that has no value and no source, a schema that names no type, and cuts a long value', async () => {
    const { w, s } = configuring()
    const base = { kind: 'ordinary', title: 't', revision: '1', writable: 'yes' } as const
    const unset = { kind: 'unset' } as const
    w.settings.items.set('note/docs', [
      { ...base, item: 'bare', schema: true, own: unset, effective: unset, source: null },
      {
        ...base,
        item: 'loose',
        schema: { minimum: 1 },
        own: unset,
        effective: unset,
        source: null,
      },
      {
        ...base,
        item: 'long',
        schema: { type: 7 },
        own: { kind: 'set', value: 'x'.repeat(300) },
        effective: { kind: 'set', value: 'x'.repeat(300) },
        source: 'tenant',
      },
    ])
    const [, bare, loose, long] = (await s.text('settings', DOCS)).split('\n')
    expect(bare).toMatch(/^bare\s+unset\s+json$/u)
    expect(loose).toMatch(/^loose\s+unset\s+json$/u)
    expect(long).toMatch(/^long\s+"x{199}\.\.\.\s+set here\s+json$/u)
  })

  it('an extension with no setting says so', async () => {
    const { w, s } = configuring()
    w.settings.items.set('note/docs', [])
    expect(await s.text('settings', DOCS)).toBe(
      lines('done OmneExtensions settings note docs', 'It has no setting.', 'tree rev 7c1f.41'),
    )
  })

  it.each([
    ['not held', {}, { category: 'note', name: 'gone' }, notHeld('gone')],
    ['denied', { read: 'denied' }, DOCS, DENIED],
    ['not readable', { read: 'unavailable' }, DOCS, SILENT],
    ['without the settings face', { face: 'absent' }, DOCS, SILENT],
  ] as const)('%s: a failure that says so', async (_case, over, params, text) => {
    const failure = await configuring(over).s.failure('settings', params)
    expect(failure).toBe(`OmneExtensions settings ${text}`)
  })

  it('a category not there now names the ones that are, while category "independent" reads and writes independent settings by <provider>/<definition>', async () => {
    const failure = await configuring().s.failure('settings', { category: 'nope', name: 'docs' })
    expect(failure).toContain('it takes one of bundle, kit, note; you gave "nope".')
    const { w, s } = configuring()
    w.settings.items.set('independent/plugin:brief/mode', [
      {
        kind: 'ordinary',
        item: 'on',
        title: '简报模式',
        revision: '1',
        schema: { type: 'boolean' },
        own: { kind: 'unset' },
        effective: { kind: 'set', value: false },
        source: 'default',
        writable: 'yes',
      },
    ])
    expect(
      await s.text('settings', { category: 'independent', name: 'plugin:brief/mode' }),
    ).toContain('on   false   default   boolean')
    expect(
      await s.text('configure', {
        id: 'ind-1',
        category: 'independent',
        name: 'plugin:brief/mode',
        item: 'on',
        value: true,
      }),
    ).toContain(
      '"category":"independent","name":"plugin:brief/mode","item":"on","value":true,"changed":true}',
    )
    const missingInd = await s.failure('settings', {
      category: 'independent',
      name: 'plugin:brief/missing',
    })
    expect(missingInd).toBe(
      `OmneExtensions settings ${CORRECT}name: no independent settings are declared under it; it is written as <provider>/<definition>; you gave "plugin:brief/missing".`,
    )
  })

  it.each([
    ['plugin:brief/mode', 'on the page of plugin brief'],
    ['calendar/environment', 'on the settings page'],
  ])('tells the page a person changes %s on: %s', async (name, page) => {
    const { w, s } = configuring()
    const found = DOCS_SETTINGS.find(one => one.item === 'program-calls')!
    w.settings.items.set(`independent/${name}`, [
      { ...found, writable: 'by-person' } as typeof found,
    ])
    const text = await s.text('settings', { category: 'independent', name })
    expect(text).toContain(`it is for a person to set, ${page}`)
    expect(text).toContain(`is set by a person, ${page} or on a card.`)
  })
})

// AS-28: the agent writes an ordinary setting of the tenant layer, and nothing else.
describe('configure', () => {
  const OPEN = { id: 'c1', ...DOCS, item: 'program-calls', value: true }

  it('writes an ordinary setting at the revision it read, and answers with the receipt', async () => {
    const { w, s } = configuring()
    expect(await s.text('configure', OPEN)).toBe(
      lines(
        'done OmneExtensions configure',
        '{"id":"c1","category":"note","name":"docs","item":"program-calls","value":true,"changed":true}',
        'written. settings shows the value now.',
        'tree rev 7c1f.41',
      ),
    )
    expect(w.settings.written).toEqual([
      {
        asset: DOCS,
        item: 'program-calls',
        operation: expect.stringMatching(/^configure\/sha256:[0-9a-f]{64}$/u),
        revision: '4',
        change: { kind: 'set', value: true },
      },
    ])
    expect(await s.text('settings', DOCS)).toContain('program-calls   true ')
  })

  it('clears the value of this layer', async () => {
    const { w, s } = configuring()
    const text = await s.text('configure', { id: 'c2', ...DOCS, item: 'target', clear: true })
    expect(text).toContain('"item":"target","cleared":true,"changed":true}')
    expect(w.settings.written.map(sent => sent.change)).toEqual([{ kind: 'clear' }])
  })

  it.each([
    [
      'a secret',
      'credential',
      'did not run: credential is a secret, and its value is not written through this tool. Sending it again will not help. Instead: ask the person to set it on the page of note docs.',
    ],
    [
      'a permission',
      'invoke',
      'did not run: invoke is a permission, and it is not read or written through this tool. Sending it again will not help. Instead: the person decides it on a card or on the page of note docs.',
    ],
    [
      'a setting that is not there',
      'colour',
      `${CORRECT}item: note docs has no such setting; it takes one of target, program-calls, region; you gave "colour".`,
    ],
    [
      'a setting this layer may not write',
      'region',
      'did not run: region cannot be written here: locked by the organization. Nothing in this call changes that: take another way, or tell the person.',
    ],
  ] as const)('%s is not written, and says why', async (_case, item, text) => {
    const { w, s } = configuring()
    const failure = await s.failure('configure', { id: 'c3', ...DOCS, item, value: 'x' })
    expect(failure).toBe(`OmneExtensions configure ${text}`)
    expect(w.settings.written).toEqual([])
    const cleared = await s.failure('configure', { id: 'c4', ...DOCS, item, clear: true })
    expect(cleared).toBe(failure)
    expect(w.settings.written).toEqual([])
  })

  it('one that is for a person to set is read and never written, neither set nor cleared', async () => {
    const { w, s } = configuring()
    const found = DOCS_SETTINGS.find(one => one.item === 'program-calls')!
    w.settings.items.set('note/docs', [{ ...found, writable: 'by-person' } as typeof found])
    const why =
      'program-calls cannot be written here: it is for a person to set, on the page of note docs'
    expect(await s.text('settings', DOCS)).toContain(
      'it is for a person to set, on the page of note docs',
    )
    for (const change of [{ value: true }, { clear: true }])
      expect(
        await s.failure('configure', { id: 'c9', ...DOCS, item: 'program-calls', ...change }),
      ).toContain(why)
  })

  it('an experiment is read and never written, neither set nor cleared', async () => {
    const { w, s } = configuring()
    const found = DOCS_SETTINGS.find(one => one.item === 'program-calls')!
    w.settings.items.set('note/docs', [{ ...found, writable: 'experiment' } as typeof found])
    const why = 'it is an experiment, which a person sets on the page of note docs'
    const listed = await s.text('settings', DOCS)
    expect(listed).toMatch(/^program-calls\s+false\s+default\s+boolean\s+cannot be written here/mu)
    expect(listed).toContain(why)
    for (const change of [{ value: true }, { clear: true }])
      expect(
        await s.failure('configure', { id: 'c9', ...DOCS, item: 'program-calls', ...change }),
      ).toContain(`program-calls cannot be written here: ${why}`)
    expect(w.settings.written).toEqual([])
  })

  it.each([
    ['neither a value nor clear', {}],
    ['both a value and clear', { value: true, clear: true }],
    ['clear that is false', { clear: false }],
  ])('%s is invalid, and nothing is read or written', async (_case, given) => {
    const { w, s } = configuring()
    const failure = await s.failure('configure', {
      id: 'c5',
      ...DOCS,
      item: 'program-calls',
      ...given,
    })
    expect(failure).toContain('give value to write the setting, or clear: true to clear')
    expect(w.settings.written).toEqual([])
  })

  it('a value beside clear: false is written; null is a value, and is written over a setting that is not set', async () => {
    const { w, s } = configuring()
    await s.text('configure', { ...OPEN, clear: false })
    await s.text('configure', { id: 'c6', ...DOCS, item: 'target', value: null })
    const nulled = configuring()
    await nulled.s.text('configure', { id: 'c6', ...DOCS, item: 'program-calls', value: null })
    expect([...w.settings.written, ...nulled.w.settings.written].map(sent => sent.change)).toEqual([
      { kind: 'set', value: true },
      { kind: 'set', value: null },
      { kind: 'set', value: null },
    ])
  })

  it('an asset with no ordinary setting says so when asked to write one', async () => {
    const { w, s } = configuring()
    w.settings.items.set(
      'note/docs',
      DOCS_SETTINGS.filter(one => one.kind !== 'ordinary'),
    )
    const failure = await s.failure('configure', { ...OPEN, item: 'colour' })
    expect(failure).toContain(
      'item: note docs has no such setting; it has none; you gave "colour".',
    )
  })

  it('a value the layer already has is not written again: the same command after an unknown answer finds it done', async () => {
    const { w, s } = configuring({ next: 'unknown' })
    const lost = await s.failure('configure', OPEN)
    expect(lost).toBe(`OmneExtensions configure: ${AGAIN}`)
    w.settings.items.set(
      'note/docs',
      DOCS_SETTINGS.map(one =>
        one.item === 'program-calls' && one.kind === 'ordinary'
          ? { ...one, own: { kind: 'set', value: true }, effective: { kind: 'set', value: true } }
          : one,
      ),
    )
    expect(await s.text('configure', OPEN)).toBe(
      lines(
        'done OmneExtensions configure',
        '{"id":"c1","category":"note","name":"docs","item":"program-calls","value":true,"changed":false}',
        'this layer already has it so.',
        'tree rev 7c1f.41',
      ),
    )
    expect(w.settings.written).toHaveLength(1)
    const fresh = configuring()
    const unset = { id: 'c9', ...DOCS, item: 'program-calls', clear: true }
    expect(await fresh.s.text('configure', unset)).toContain('"cleared":true,"changed":false}')
    expect(fresh.w.settings.written).toEqual([])
  })

  it('one id for one write at one revision is one operation; another value, item or revision is another', async () => {
    const operationOf = async (params: object, revision = '4') => {
      const { w, s } = configuring({ next: 'unavailable' })
      w.settings.items.set(
        'note/docs',
        DOCS_SETTINGS.map(one => ({ ...one, revision })),
      )
      await s.failure('configure', params)
      return w.settings.written[0]?.operation
    }
    const first = await operationOf(OPEN)
    expect(await operationOf(OPEN)).toBe(first)
    expect(await operationOf({ ...OPEN, value: false })).not.toBe(first)
    expect(await operationOf({ ...OPEN, value: 'yes' })).not.toBe(first)
    expect(await operationOf({ ...OPEN, id: 'c7' })).not.toBe(first)
    expect(await operationOf({ ...OPEN, item: 'target' })).not.toBe(first)
    expect(await operationOf(OPEN, '5')).not.toBe(first)
  })

  it.each([
    [
      'invalid',
      `${CORRECT}value: it does not fit program-calls, whose schema is {"type":"boolean"}; you gave true.`,
    ],
    [
      'conflict',
      'changed nothing: program-calls changed while this was being written; a new try takes a new id. Read it again with OmneExtensions settings, then decide.',
    ],
    [
      'locked',
      'did not run: program-calls cannot be written here: locked by the organization. Nothing in this call changes that: take another way, or tell the person.',
    ],
    [
      'out-of-bound',
      `${CORRECT}value: it is outside what the organization allows for program-calls; you gave true.`,
    ],
    [
      'prohibited-above',
      'did not run: program-calls cannot be written here: prohibited by the organization. Nothing in this call changes that: take another way, or tell the person.',
    ],
    [
      'not-a-source',
      'did not run: program-calls cannot be written here: this layer does not set it. Nothing in this call changes that: take another way, or tell the person.',
    ],
    ['gone', notHeld('docs')],
    ['denied', DENIED],
    ['unavailable', SILENT],
  ] as const)('the write answers %s: says why', async (next, text) => {
    const { s } = configuring({ next })
    expect(await s.failure('configure', OPEN)).toBe(`OmneExtensions configure ${text}`)
  })

  it('the write changes nothing: done, saying so', async () => {
    const { s } = configuring({ next: 'no-change' })
    const answer = await s.run('configure', OPEN)
    expect(answer).toMatchObject({ ok: expect.stringContaining('"changed":false}') })
    expect(answer).toMatchObject({ ok: expect.stringContaining('this layer already has it so.') })
    expect(answer).toMatchObject({
      ok: expect.stringMatching(/^done OmneExtensions configure\n/u),
    })
  })

  it.each([
    ['not held', {}, { ...OPEN, name: 'gone' }, notHeld('gone')],
    ['denied', { read: 'denied' }, OPEN, DENIED],
    ['not readable', { read: 'unavailable' }, OPEN, SILENT],
    ['without the settings face', { face: 'absent' }, OPEN, SILENT],
  ] as const)('%s: nothing is written', async (_case, over, params, text) => {
    const { w, s } = configuring(over)
    const failure = await s.failure('configure', params)
    expect(failure).toBe(`OmneExtensions configure ${text}`)
    expect(w.settings.written).toEqual([])
  })
})

describe('what a publish or an enable brings, held against brings (AS-31)', () => {
  const SOURCE_LINE = {
    mark: '+',
    of: null,
    point: 'notification.sources',
    key: 'feed',
    says: '→ in effect',
  } as const
  const changes = (
    code: readonly { point: string; key: string; side: 'server' }[],
    source = false,
  ) =>
    ({
      kind: 'changes',
      lines: source ? [SOURCE_LINE] : [],
      loads: null,
      advice: null,
      code,
    }) as const
  const IMPACT = {
    source: changes([{ point: 'notification.sources', key: 'feed', side: 'server' }], true),
    code: changes([{ point: 'access.protocols', key: 'clock/v1', side: 'server' }]),
    data: changes([]),
    unread: { kind: 'unavailable', reason: 'no client is connected' },
  } as const
  const BROUGHT = { source: 'a notification source', code: 'code that runs', data: 'only data' }
  const RANK = { data: 0, code: 1, source: 2 } as const
  type Brings = keyof typeof RANK
  /** The category, what its impact tells, and what it then brings: an MCP endpoint always a source; a plugin unread a source too. */
  const CASES: readonly (readonly [string, keyof typeof IMPACT, Brings])[] = [
    ['plugin', 'source', 'source'],
    ['plugin', 'code', 'code'],
    ['plugin', 'data', 'data'],
    ['plugin', 'unread', 'source'],
    ['mcp', 'data', 'source'],
    ['mcp', 'unread', 'source'],
    ['note', 'code', 'code'],
    ['note', 'data', 'data'],
    ['note', 'unread', 'data'],
  ]
  const contentOf = (category: string) =>
    category === 'plugin' ? { dir: 'plugins/pill-send' } : { data: { text: 'x' } }

  function brought(impact: (typeof IMPACT)[keyof typeof IMPACT]) {
    const w = world({ impact: { of: async () => impact } })
    w.categories.contribute({
      ...BUNDLE,
      contract: {
        ...BUNDLE.contract,
        category: 'plugin',
        layout: { ...BUNDLE.contract.layout!, namespace: 'plugins' },
      },
      point: 'plugins.items',
    })
    w.categories.contribute({
      ...NOTE,
      contract: { ...NOTE.contract, category: 'mcp' },
      point: 'mcp.items',
      brings: 'source',
    })
    return bound(w)
  }

  it('one whose brings is below what it brings is refused and nothing is changed; equal, above, or no brings goes on', async () => {
    const table: Record<string, string> = {}
    const expected: Record<string, string> = {}
    let calls = 0
    for (const [category, impact, actual] of CASES)
      for (const brings of ['source', 'code', 'data', undefined] as const)
        for (const command of ['publish', 'enable'] as const) {
          const s = brought(IMPACT[impact])
          const name = 'w'
          await s.text('publish', { id: 'held', category, name, ...contentOf(category) })
          const params = {
            id: 'op',
            category,
            name,
            ...(command === 'publish' ? contentOf(category) : {}),
            ...(brings === undefined ? {} : { brings }),
          }
          const answer = await s.run(command, params)
          calls += 1
          const at = `${command} ${category}(${impact}) brings ${brings ?? 'none'}`
          table[at] =
            'failure' in answer
              ? callFailureText('it', answer.failure as CallFailure)
              : (answer.ok.split('\n')[0] as string)
          expected[at] =
            brings !== undefined && RANK[brings] < RANK[actual]
              ? `it ${CORRECT}brings: this ${category} brings ${BROUGHT[actual]}, so it takes "${actual}"; you gave "${brings}".`
              : `done OmneExtensions ${command}`
          if ('failure' in answer)
            expect(await s.text('result', { id: 'op' })).toContain(
              'nothing was done under the id "op"',
            )
        }
    console.log(`brings against what it brings: ${calls} distinct calls`)
    expect(table).toEqual(expected)
  })
})

describe('help with category/<place>: progressive disclosure of named places', () => {
  it('serves a named place on demand and keeps the trial line when an overview is capped', async () => {
    const w = world()
    w.categories.contribute({
      ...NOTE,
      contract: { ...NOTE.contract, category: 'guide' },
      point: 'guides.items',
      display: {
        title: '指南',
        summary: 'A guide.',
        when: 'When writing a guide.',
        trial: 'Try it once after publishing.',
        authoring: Array.from(
          { length: 120 },
          (_, i) => `- item_${String(i)}: ${'x'.repeat(50)}`,
        ).join('\n'),
        places: {
          alpha: 'Alpha detail line one.\nAlpha detail line two.',
        },
      },
    })
    const s = bound(w)
    const overview = await s.text('help', { name: 'publish', category: 'guide' })
    expect(new TextEncoder().encode(overview).byteLength).toBeLessThanOrEqual(5120)
    expect(overview).toContain(
      'more lines. Ask for one place on its own: help with category guide/<name>.',
    )
    expect(overview).toContain('how to try one: Try it once after publishing.')

    const place = await s.text('help', { name: 'publish', category: 'guide/alpha' })
    expect(place).toContain('category guide   alpha')
    expect(place).toContain('Alpha detail line one.')
    expect(place).toContain('Alpha detail line two.')
    expect(place).toContain('the whole category: help with category guide')
  })
})
