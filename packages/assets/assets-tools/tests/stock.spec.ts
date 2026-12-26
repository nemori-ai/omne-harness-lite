import {
  attachReleaseSource,
  type PluginStock,
  type StockedPlugin,
  type StockInstalled,
} from '@omne-harness/assets-tools'
import { describe, expect, it } from 'vitest'
import { author, bound, NOTE, world } from './world.ts'

const VIEW: StockedPlugin = {
  name: 'excalidraw-view',
  summary: '看 Excalidraw 的图',
  version: 'sha256:carried',
  standing: 'absent',
  places: [
    {
      side: 'client',
      point: 'file-view.views',
      key: '.excalidraw',
      title: 'Excalidraw 画布',
      code: true,
    },
  ],
  needs: [],
  hosts: [],
}
const VAULT: StockedPlugin = {
  name: 'obsidian-vault',
  summary: '按知识库看一个目录',
  version: 'sha256:vault',
  standing: 'absent',
  places: [
    { side: 'client', point: 'workspace.convention-view', key: 'vault', title: null, code: true },
    { side: 'server', point: 'tool.entry-sources', key: 'vault__', title: null, code: true },
  ],
  needs: ['workspace-files'],
  hosts: ['example.org'],
}

function stock(
  plugins: readonly StockedPlugin[],
  answer: StockInstalled = {
    kind: 'installed',
    version: 'sha256:carried',
    recalled: false,
    now: 'enabled',
  },
) {
  const asked: unknown[] = []
  const face: PluginStock = {
    async find(key) {
      asked.push(key)
      const found = plugins.filter(
        ({ places }) => key === undefined || places.some(place => place.key === key),
      )
      return { kind: 'read', plugins: found }
    },
    async install(input) {
      asked.push(input)
      return answer
    },
  }
  return { asked, stock: face }
}
const SEEN_AT_ONCE =
  'A file of its kind that is open now is drawn at once, in the same place: tell the person to look, not to open it again. Where they have typed something not saved yet, the text stays, and a button there changes to the new view.'
const NEXT =
  'Before you tell the person it is done, ask OmneExtensions show: each place in effect, and nothing that went wrong. While a client has not told yet it is not known; ask again in a moment.'

describe('what came with the deployment', () => {
  it('is found by the ending of a file: what it puts where, what of it runs and where, and how to install it', async () => {
    const s = stock([VIEW, VAULT])
    const text = await bound(world({ stock: s.stock })).text('list', {
      available: true,
      key: '.excalidraw',
    })
    expect(text.split('\n')).toEqual([
      'done OmneExtensions list',
      'This deployment carries 1 plugin for .excalidraw that this tenant could install.',
      'excalidraw-view   看 Excalidraw 的图',
      '    file-view.views .excalidraw   Excalidraw 画布',
      "    brings code that runs in the person's client",
      'Install one with OmneExtensions install and its name.',
      'tree rev 7c1f.41',
    ])
    expect(s.asked).toEqual(['.excalidraw'])
  })

  it('all of them are listed without a key, each with what it uses and whom it connects to', async () => {
    const s = stock([VIEW, VAULT])
    const text = await bound(world({ stock: s.stock })).text('list', {
      category: 'plugin',
      available: true,
    })
    expect(text).toContain('This deployment carries 2 plugins that this tenant could install.')
    expect(text).toContain(
      "    brings code that runs in the person's client and on the server; uses workspace-files; connects to example.org",
    )
  })

  it.each(['excalidraw', '.Excalidraw', '结算流程.excalidraw'])(
    'a key nothing is listed for, %s, is answered with all that is carried and the keys they are listed for',
    async key => {
      const s = stock([VIEW, { ...VAULT, standing: 'held' }])
      const text = await bound(world({ stock: s.stock })).text('list', { available: true, key })
      expect(text.split('\n')).toEqual([
        'done OmneExtensions list',
        `Nothing this deployment carries is listed for exactly ${key}. All that it carries is below; a key is written just as it stands there.`,
        'excalidraw-view   看 Excalidraw 的图',
        '    file-view.views .excalidraw   Excalidraw 画布',
        "    brings code that runs in the person's client",
        'obsidian-vault   按知识库看一个目录',
        '    workspace.convention-view vault',
        '    tool.entry-sources vault__',
        "    brings code that runs in the person's client and on the server; uses workspace-files; connects to example.org",
        'obsidian-vault is held already and enabled; show says whether it is in effect.',
        'Install one with OmneExtensions install and its name.',
        'When none of them does it, two ways are left: write one and publish it, or ask the person for one to publish. Say plainly that none was ready.',
        'tree rev 7c1f.41',
      ])
      expect(s.asked).toEqual([key, undefined])
    },
  )

  it('the help of list says how a kind of file is written as a key', async () => {
    expect(await bound(world()).text('help', { name: 'list' })).toContain(
      'key: Goes with available true. For a kind of file: its ending with the dot, such as .drawio.',
    )
  })

  it('when the rest cannot be read, a key nothing is listed for is no answer that there is none', async () => {
    const { stock: face } = stock([])
    const find: PluginStock['find'] = async key =>
      key === undefined ? { kind: 'unavailable' } : face.find(key)
    const s = bound(world({ stock: { ...face, find } }))
    expect(await s.failure('list', { available: true, key: 'excalidraw' })).toContain(
      'what this deployment carries cannot be read now',
    )
  })

  it('none carried at all is said as that, with the two ways left, and no place on the web is named', async () => {
    const text = await bound(world({ stock: stock([]).stock })).text('list', {
      available: true,
      key: '.drawio',
    })
    expect(text).toContain(
      'This deployment carries no plugin for .drawio that this tenant could install.',
    )
    expect(text).toContain('Two ways are left: write one and publish it, or ask the person for one')
    expect(text).not.toMatch(/https?:|download/iu)
  })

  it.each([
    ['disabled', 'excalidraw-view is held already and disabled; enable puts it back in effect.'],
    ['held', 'excalidraw-view is held already and enabled; show says whether it is in effect.'],
    [
      'other',
      'excalidraw-view is held in another version; install with replace true takes the version carried here.',
    ],
  ] as const)(
    'one that is %s already is not offered, and its standing is told',
    async (standing, said) => {
      const s = stock([{ ...VIEW, standing }])
      const text = await bound(world({ stock: s.stock })).text('list', {
        available: true,
        key: '.excalidraw',
      })
      expect(text).toContain('carries no plugin for .excalidraw')
      expect(text).toContain(said)
      expect(text).not.toContain('Two ways are left')
    },
  )

  it('that cannot be read is a failure and not an empty list', async () => {
    const away: PluginStock = {
      find: async () => ({ kind: 'unavailable' }),
      install: async () => ({ kind: 'unavailable' }),
    }
    for (const given of [{}, { stock: away }]) {
      const s = bound(world(given))
      expect(await s.failure('list', { available: true })).toContain(
        'what this deployment carries cannot be read now',
      )
    }
  })

  it('no other category has any, and a key alone, or no category at all, is told what it lacks', async () => {
    const s = bound(world({ stock: stock([VIEW]).stock }))
    expect(await s.failure('list', { category: 'note', available: true })).toContain('available')
    expect(await s.failure('list', { category: 'note', key: '.x' })).toContain(
      'give it with available true',
    )
    expect(await s.failure('list', {})).toContain('OmneExtensions categories names those')
  })

  it('a held one of another version than the one carried says so where it is listed', async () => {
    const w = world({ stock: stock([{ ...VIEW, name: 'a', standing: 'other' }]).stock })
    w.categories.contribute({
      ...NOTE,
      contract: { ...NOTE.contract, category: 'plugin' },
      point: 'plugin.plugins',
    })
    const s = bound(w)
    for (const [at, name] of ['a', 'b'].entries())
      await s.text('publish', {
        id: `n${String(at)}`,
        category: 'plugin',
        name,
        data: { text: 'hi' },
        brings: 'source',
      })
    const rows = (await s.text('list', { category: 'plugin' })).split('\n')
    expect(rows.find(row => row.startsWith('a '))).toContain('carries another version of it')
    expect(rows.find(row => row.startsWith('b '))).not.toContain('carries another version')
  })
})

describe('installing one', () => {
  it('is one call with its name: the receipt, then what to look at before saying it is done', async () => {
    const s = stock([VIEW])
    const text = await bound(world({ stock: s.stock })).text('install', {
      id: 'i1',
      name: 'excalidraw-view',
    })
    expect(text.split('\n')).toEqual([
      'done OmneExtensions install',
      '{"id":"i1","category":"plugin","name":"excalidraw-view","version":"sha256:carried","changed":true,"recalled":false,"now":"enabled"}',
      SEEN_AT_ONCE,
      NEXT,
      'tree rev 7c1f.41',
    ])
    expect(s.asked).toEqual([{ operationId: 'i1', name: 'excalidraw-view', replace: false }])
  })

  it.each<readonly [string, StockInstalled, readonly string[]]>([
    [
      'the same again under one id',
      { kind: 'installed', version: 'sha256:carried', recalled: true, now: 'enabled' },
      ['"changed":false,"recalled":true', NEXT],
    ],
    [
      'held already',
      { kind: 'unchanged', version: 'sha256:carried', now: 'enabled' },
      ['It was held already, in this very version.', NEXT],
    ],
    [
      'held already and disabled',
      { kind: 'unchanged', version: 'sha256:carried', now: 'disabled' },
      ['It is held already and disabled. It was not enabled: enable does that.'],
    ],
    [
      'put in the place of one that was disabled',
      { kind: 'installed', version: 'sha256:carried', recalled: false, now: 'disabled' },
      ['"changed":true', 'stays disabled, as the one before it was', 'enable does that.'],
    ],
    [
      'sent again after it was removed',
      { kind: 'installed', version: 'sha256:carried', recalled: true, now: 'removed' },
      ['"now":"removed"', 'this tenant holds none now', 'take a new id'],
    ],
    [
      'sent again after another version took its place',
      { kind: 'installed', version: 'sha256:carried', recalled: true, now: 'replaced' },
      ['"now":"replaced"', 'another version took its place'],
    ],
    [
      'whose standing cannot be read',
      { kind: 'installed', version: 'sha256:carried', recalled: false, now: 'unread' },
      ['"now":"unread"', 'cannot be read at this moment'],
    ],
  ])('%s is done, and says which', async (_, answer, said) => {
    const text = await bound(world({ stock: stock([VIEW], answer).stock })).text('install', {
      id: 'i1',
      name: 'excalidraw-view',
    })
    for (const each of said) expect(text).toContain(each)
    expect(text.includes(NEXT)).toBe('now' in answer && answer.now === 'enabled')
  })

  it.each<readonly [StockInstalled, string]>([
    [{ kind: 'not-stocked' }, 'this deployment carries no plugin of that name'],
    [
      { kind: 'differs', held: 'sha256:mine', stocked: 'sha256:carried' },
      '(sha256:mine; carried here: sha256:carried), perhaps changed by the person. It stays as it is.',
    ],
    [{ kind: 'operation-conflict' }, 'another input has it already'],
    [{ kind: 'conflict' }, 'changed while this ran'],
    [{ kind: 'denied' }, 'may not act for the tenant'],
    [{ kind: 'unknown', operationId: 'i1' }, 'took effect'],
    [{ kind: 'invalid', reason: 'its files do not add up' }, 'its files do not add up'],
  ])('%o is no success', async (answer, said) => {
    const s = bound(world({ stock: stock([VIEW], answer).stock }))
    expect(await s.failure('install', { id: 'i1', name: 'excalidraw-view' })).toContain(said)
  })

  it('the card for the person says what it is, where it goes, where its code runs and whom it connects to', async () => {
    const tool = author()
    const decoded = tool.decode('install', { id: 'i1', name: 'obsidian-vault', replace: true })
    if ('failure' in decoded) throw new Error('decode')
    const describing = tool.registration.operations.find(([name]) => name === 'install')?.[1]
    const { signal } = new AbortController()
    const standing = { ...VAULT, standing: 'other' } as const
    const detach = attachReleaseSource(signal, {
      stock: () => stock([standing]).stock,
    } as never)
    const card = await describing?.describeRelease?.({
      principal: 'agent',
      tenant: 'tenant-a',
      arguments: decoded.ok,
      signal,
    } as never)
    detach()
    expect(card).toEqual({
      rows: [
        { label: '动作', value: '装上随应用带来的一份' },
        { label: '名字', value: 'obsidian-vault' },
        { label: '做什么', value: '按知识库看一个目录' },
        {
          label: '往哪些点放',
          value: 'workspace.convention-view「vault」、tool.entry-sources「vault__」',
        },
        { label: '代码在哪跑', value: '客户端、服务端' },
        { label: '会连哪些主机', value: 'example.org' },
        { label: '现在持有的那一份', value: '换成这一份' },
      ],
    })
  })
})
