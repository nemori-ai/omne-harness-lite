import { describe, expect, it } from 'vitest'
import { declare } from '@omne-harness/dynamis'
import type { ClientTree } from '@omne-harness/plugin-tools'
import {
  SKILLS,
  contract,
  desktop,
  entry,
  registryOf,
  serverParts,
  sighted,
  type World,
} from './world.ts'

type Point = ClientTree['points'][number]
type Rules = NonNullable<Point['contract']>

const rules = (over: Partial<Rules> = {}): Rules => ({
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of a part',
  gives: 'the token values of the part',
  item: { kind: 'data', fields: [{ name: 'data', kind: 'record' }] },
  resolve: 'most-specific',
  binding: 'run',
  onError: 'the part keeps its own values',
  version: 1,
  revision: 3,
  example: null,
  ...over,
})

const TOKENS: Point = {
  name: 'shell.tokens',
  summary: 'The tokens put on a part.',
  contract: rules({
    keyFrom: 'shell.parts',
    item: { kind: 'data', fields: [{ name: 'tokens', kind: 'object' }] },
    example: '{"point":"shell.tokens","key":"shell.app","data":{"--accent":"#1f8f4e"}}',
  }),
  dataKeys: [
    { name: '--surface', now: '#ffffff' },
    { name: '--accent', now: '#3366ff' },
    { name: '--radius', now: null },
  ],
}
const STYLE: Point = {
  name: 'shell.part-style',
  summary: 'The style of a part.',
  contract: rules({
    keyFrom: 'shell.parts',
    item: { kind: 'data', fields: [{ name: 'style', kind: 'object' }] },
    example: '{"point":"shell.part-style","key":"x","data":{"base":{"color":"red"}}}',
  }),
}
const RENDER: Point = {
  name: 'shell.part-render',
  summary: 'How a part is drawn.',
  contract: rules({
    keyFrom: 'shell.parts',
    item: { kind: 'pure', fields: [{ name: 'render', kind: 'function' }] },
    example: [
      '{"point":"shell.part-render","key":"x","module":"send.js","export":"draw"}',
      'send.js: export const draw = host => host.default',
    ].join('\n'),
  }),
}

const shell = (over: Partial<ClientTree> = {}): ClientTree =>
  desktop({
    points: [TOKENS, STYLE, RENDER, ...desktop().points],
    parts: [
      ...desktop().parts,
      {
        name: 'shell.app',
        label: '整个应用',
        summary: '应用的全部界面。',
        depths: ['tokens', 'style', 'render'],
        within: null,
      },
    ],
    ...over,
  })

const world = (over: Partial<World> = {}): World => ({
  server: registryOf(...serverParts()),
  clients: [shell()],
  scope: ['t1'],
  ...over,
})

describe('show a point: both trees in one form', () => {
  it('a client point with rules: the rules, the example to copy, the names its data may use', async () => {
    expect(await sighted(world()).text('show', { name: 'shell.tokens' })).toBe(
      [
        'done OmneExtensionPoints show',
        'shell.tokens   point, client   v1.3',
        'The tokens put on a part.',
        'key: the name of a part',
        'keys from: shell.parts',
        'holds: one per key; among several, the most specific scope wins; two at the same scope are a conflict',
        'may change: while running',
        'a member gives: data. fields: tokens (object)',
        'the host gives it: the token values of the part',
        'when it throws: the part keeps its own values',
        'a member, to copy:',
        '  {"point":"shell.tokens","key":"shell.app","data":{"--accent":"#1f8f4e"}}',
        'names its data may use (3), with the value now:',
        '  --accent    #3366ff',
        '  --radius',
        '  --surface   #ffffff',
        'tree rev 7c1f.0',
      ].join('\n'),
    )
  })

  it('every line of a longer example is indented two', async () => {
    const text = await sighted(world()).text('show', { name: 'shell.part-render' })
    expect(text).toContain(
      'a member, to copy:\n  {"point":"shell.part-render","key":"x","module":"send.js","export":"draw"}\n  send.js: export const draw = host => host.default\ntree rev',
    )
    expect(text).not.toContain('now:')
  })

  it('more than 200 names: the first 200, then how many more', async () => {
    const many = Array.from({ length: 203 }, (_, at) => ({
      name: `--n${String(at).padStart(3, '0')}`,
      now: null,
    }))
    const text = await sighted(
      world({ clients: [shell({ points: [{ ...TOKENS, dataKeys: many }] })] }),
    ).text('show', { name: 'shell.tokens' })
    const lines = text.split('\n')
    expect(lines).toContain('names its data may use (203), with the value now:')
    expect(lines).toContain('  --n199')
    expect(lines).not.toContain('  --n200')
    expect(lines.at(-2)).toBe('  and 3 more')
  })

  it('a description longer than the first look still leaves what is placed now in view', async () => {
    const long = Array.from(
      { length: 160 },
      (_, at) => `rule ${String(at)} of how a skill is written`,
    )
    const server = registryOf(
      ['skill', [declare(contract(SKILLS, { arity: 'keyed-one', gives: long.join('\n') }))]],
      ['pdf', [entry(SKILLS, 'pdf-tools', { scope: ['t1'] })]],
    )
    const text = await sighted(world({ server })).text('show', { name: SKILLS })
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(4096)
    expect(text).toContain('more lines. Ask for one place on its own')
    expect(text.slice(text.indexOf('\nnow:\n'))).toContain('pdf-tools')
  })

  it('a description longer than the first look still leaves the member to copy whole', async () => {
    const long = Array.from(
      { length: 160 },
      (_, at) => `rule ${String(at)} of how a skill is written`,
    )
    const server = registryOf(
      ['skill', [declare(contract(SKILLS, { arity: 'keyed-one', gives: long.join('\n') }))]],
      ['pdf', [entry(SKILLS, 'pdf-tools', { scope: ['t1'] })]],
    )
    const text = await sighted(world({ server })).text('show', { name: SKILLS })
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(4096)
    expect(text).toContain('more lines. Ask for one place on its own')
    expect(text).toContain('how to try one: Put one, then read the point: it is there.\n')
    expect(text).toContain(
      'a member, to copy:\n  {"point":"skill.skills","key":"<key>","data":{"label":"one"}}\nnow:\n',
    )
  })

  it('a long shape of the point is cut before the ports lent, each method with its sentence', async () => {
    const wide = Object.fromEntries(
      Array.from({ length: 90 }, (_, at) => [
        `field${String(at)}`,
        { shape: { kind: 'text' }, says: 'one of the many fields an item of this point may write' },
      ]),
    )
    const ports = contract('plugin.ports', {
      gives: `a port for one caller: ${'what each method of a port takes and answers; '.repeat(40)}`,
      onError: `the port is not there: ${'and the plugin that needs it waits; '.repeat(40)}`,
      item: { kind: 'pure', fields: { make: 'function' }, shape: { kind: 'object', fields: wide } },
    })
    const lent = (key: string) =>
      entry('plugin.ports', key, {
        item: {
          make: () => ({}),
          methods: {
            fetch: {
              takes: { kind: 'object', fields: { url: { shape: { kind: 'text' } } } },
              says: `only GET is sent by ${key}`,
              answers: 'done with the body',
            },
          },
        },
      })
    const server = registryOf(['plugin', [declare(ports)]], ['web', [lent('web'), lent('feed')]])
    const admission = () =>
      ({ open: false, reason: 'the point is closed to plugins (grants-itself)' }) as const
    const text = await sighted(world({ server }), '7c1f', { admission }).text('show', {
      name: 'plugin.ports',
    })
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(4096)
    expect(text).toContain('more lines. Ask for one place on its own')
    expect(text).toContain('only GET is sent by web')
    expect(text).toContain('only GET is sent by feed')
  })

  it('thirty ports are each listed in the first look, before the shape; what they answer is told by each on its own', async () => {
    const wide = Object.fromEntries(
      Array.from({ length: 40 }, (_, at) => [`field${String(at)}`, { shape: { kind: 'text' } }]),
    )
    const ports = contract('plugin.ports', {
      item: { kind: 'pure', fields: { make: 'function' }, shape: { kind: 'object', fields: wide } },
    })
    const keys = Array.from({ length: 30 }, (_, at) => `port${String(at).padStart(2, '0')}`)
    const lent = keys.map(key =>
      entry('plugin.ports', key, {
        item: {
          make: () => ({}),
          methods: {
            fetch: {
              takes: { kind: 'object', fields: { url: { shape: { kind: 'text' } } } },
              says: `the call of ${key}`,
              answers: `done with ${'what the domain read for this call; '.repeat(12)}`,
            },
          },
        },
      }),
    )
    const server = registryOf(['plugin', [declare(ports)]], ['lender', lent])
    const admission = () =>
      ({ open: false, reason: 'the point is closed to plugins (grants-itself)' }) as const
    const text = await sighted(world({ server }), '7c1f', { admission }).text('show', {
      name: 'plugin.ports',
    })
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(4096)
    expect(text).toContain('under needs on its server side')
    for (const key of keys) expect(text).toContain(`  ${key}.fetch({ url }) — the call of ${key}\n`)
    expect(text).toContain('more lines. Ask for one place on its own')
    expect(text).not.toContain('field39: text')
    expect(text).not.toContain('what the domain read for this call')
  })

  it('what the asker holds comes before what the deployment holds, so a cut drops the deployment first', async () => {
    const server = registryOf(...serverParts(), ['base', [entry(SKILLS, 'base-tools')]])
    const text = await sighted(world({ server })).text('show', { name: SKILLS })
    const now = text.slice(text.indexOf('\nnow:\n'))
    expect(now.indexOf('pdf-tools')).toBeGreaterThan(0)
    expect(now.indexOf('pdf-tools')).toBeLessThan(now.indexOf('base-tools'))
  })

  it('within the asker scope, plugin entries come before preinstalled tenant-assets entries', async () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      entry(SKILLS, `A${String(i).padStart(2, '0')}`, { scope: ['t1'] }),
    )
    const server = registryOf(
      ['skill', [declare(contract(SKILLS))]],
      ['tenant-assets', many],
      ['plugin:counter', [entry(SKILLS, 'wordcount', { scope: ['t1'] })]],
    )
    const text = await sighted(world({ server })).text('show', { name: SKILLS })
    const now = text.slice(text.indexOf('\nnow:\n'))
    expect(now).toContain('wordcount')
    expect(now.indexOf('wordcount')).toBeLessThan(now.indexOf('A00'))
  })

  it('a point a category holds gives the member of the category to copy, not the item of the point', async () => {
    const server = registryOf(...serverParts(), [
      'weekly',
      [declare(contract('reports.sections', { example: '{"asset":"held/sales"}' }))],
    ])
    const admission = () => ({ open: true, way: 'directory', category: 'report' }) as const
    const text = await sighted(world({ server }), '7c1f', { admission }).text('show', {
      name: 'reports.sections',
    })
    expect(text).toContain(
      'plugins: open. A member gives a directory.\na member, to copy:\n  {"point":"reports.sections","key":"<name>","directory":"<name>"}\n  <name> is the name it is published under. What one report holds, with OmneExtensions among your tools: help with name publish and category report.\n',
    )
    expect(text).not.toContain('held/sales')
    expect(text).not.toContain('plugin.json:')
  })

  it('a server point with an example shows it to copy, before now', async () => {
    const server = registryOf(...serverParts(), [
      'weekly',
      [declare(contract('reports.sections', { example: '{"key":"sales"}\nsecond line' }))],
    ])
    const text = await sighted(world({ server })).text('show', { name: 'reports.sections' })
    expect(text).toContain(
      'when it throws: the answer is unavailable\nhow to try one: Put one, then read the point: it is there.\na member, to copy:\n  {"key":"sales"}\n  second line\nnow:\n',
    )
  })

  it('shows the declared shape of a point, drills into a field by path, and drills into lent ports on both trees', async () => {
    const rich = contract('notes.source', {
      item: {
        kind: 'data',
        fields: { accept: 'object' },
        shape: {
          kind: 'object',
          fields: {
            accept: {
              shape: {
                kind: 'object',
                fields: {
                  nested: {
                    shape: { kind: 'object', fields: { mode: { shape: { kind: 'text' } } } },
                  },
                },
              },
            },
          },
        },
      },
      keyShape: { kind: 'pattern', pattern: '^[a-z]+\\.[a-z]+$', says: '<plugin>.<name>' },
    })
    const portsPoint = contract('plugin.ports', {
      item: { kind: 'pure', fields: { make: 'function' }, shape: { kind: 'json' } },
    })
    const storagePort = entry('plugin.ports', 'storage', {
      item: {
        make: () => ({}),
        example: 'await ports.storage.get({ key: "k" })',
        methods: {
          get: {
            takes: { kind: 'object', fields: { key: { shape: { kind: 'text' } } } },
            answers: '{ found: boolean }',
            says: 'read one key',
          },
        },
      },
    })
    const server = registryOf(
      ...serverParts(),
      ['notes', [declare(rich), declare(portsPoint)]],
      ['host', [storagePort]],
    )
    const clientWithPorts = shell({
      ports: [
        {
          key: 'observe',
          example: 'await ports.observe.watch({ why: "demo" })',
          methods: [
            {
              name: 'watch',
              takes: JSON.stringify({
                kind: 'object',
                fields: { why: { shape: { kind: 'text' } } },
              }),
              answers: '{ kind: "lent" }',
            },
          ],
        },
      ],
      points: [
        ...shell().points,
        {
          name: 'plugin.ports',
          summary: 'Client lent ports.',
          contract: {
            arity: 'keyed-one',
            keyFrom: null,
            key: 'port name',
            gives: 'nothing',
            item: { kind: 'pure', fields: [] },
            resolve: 'conflict',
            binding: 'build',
            onError: 'not lent',
            version: 1,
            revision: 1,
            example: null,
          },
        },
      ],
    })
    const s = sighted(world({ server, clients: [clientWithPorts] }))
    const top = await s.text('show', { name: 'notes.source' })
    expect(top).toContain('what a member is, to every field:')
    expect(top).toContain('what a key is:')
    expect(top).toContain('more inside: show notes.source/accept')
    expect(await s.text('show', { name: 'notes.source/accept' })).toContain('mode: text')
    expect(await s.text('show', { name: 'notes.source/missing' })).toContain(
      'the places of a member: accept',
    )
    const portsShown = await s.text('show', { name: 'plugin.ports' })
    expect(portsShown).toContain('storage')
    expect(portsShown).toContain('observe')
    expect(portsShown).not.toContain('[object Object]')
    expect(await s.text('show', { name: 'plugin.ports/storage' })).toContain(
      'storage.get — read one key',
    )
    expect(await s.text('show', { name: 'plugin.ports/storage/get' })).toContain('key: text')
    expect(await s.text('show', { name: 'plugin.ports/observe/watch' })).toContain('why: text')
    expect(await s.text('show', { name: 'plugin.ports/storage/unknown' })).toContain(
      'port storage has no method "unknown"',
    )
  })
})

describe('show a server point that takes code: what a member gives', () => {
  const blocks = contract('notes.blocks', {
    item: { kind: 'pure', fields: { kind: 'string' }, shape: { kind: 'json' } },
  })
  const forms = contract('plugin.guest-forms', {
    item: { kind: 'pure', fields: { form: 'function' }, shape: { kind: 'json' } },
  })
  const form = entry('plugin.guest-forms', 'notes.blocks', {
    item: { form: () => ({}), gives: '{ kind } or data { from }', example: '{"key":"x"}' },
  })
  const said = async (server: ReturnType<typeof registryOf>) => {
    const admission = () => ({ open: true, way: 'code' }) as const
    const text = await sighted(world({ server }), '7c1f', { admission }).text('show', {
      name: 'notes.blocks',
    })
    return text
      .split('\n')
      .filter(
        line =>
          line.startsWith('plugins:') ||
          line.startsWith('plugin.json:') ||
          line.startsWith('your') ||
          line.startsWith('each call'),
      )
  }

  it('with a guest form, data too: the form takes it as it takes what code gives', async () => {
    const server = registryOf(['notes', [declare(blocks), declare(forms)]], ['host', [form]])
    expect(await said(server)).toEqual([
      'plugins: open. A member gives code, or data the form takes.',
      'plugin.json: {"schema":1,"name":"<name>","summary":"...","client":{"members":[...]},"server":{"members":[...]}} (no help call needed)',
      'your code gives back: { kind } or data { from }',
      'your code gets the ports of each call as the form above says',
    ])
  })

  it('a long shape and a long host line are cut before what code gives back and the exemplars', async () => {
    const wide = Object.fromEntries(
      Array.from({ length: 90 }, (_, at) => [
        `field${String(at)}`,
        {
          shape: { kind: 'text' },
          says: 'one of the many fields a member of this point may write',
        },
      ]),
    )
    const long = contract('notes.blocks', {
      gives: `the block asked for: ${'what the host hands the code of a member; '.repeat(45)}`,
      onError: `the block is not shown: ${'and the rest of the blocks answer as before; '.repeat(20)}`,
      key: `the name of a block: ${'a short name the person reads in the list of blocks; '.repeat(16)}`,
      item: { kind: 'pure', fields: { kind: 'string' }, shape: { kind: 'object', fields: wide } },
    })
    const gives = `{ kind } or data { from }: ${'what one block holds and how it is read; '.repeat(45)}`
    const longForm = entry('plugin.guest-forms', 'notes.blocks', {
      item: { form: () => ({}), gives, example: '{"key":"x"}' },
    })
    const exemplars = contract('plugin.exemplars', {
      item: {
        kind: 'data',
        fields: { title: 'string', summary: 'string', files: 'object' },
        shape: { kind: 'json' },
      },
    })
    const blocksDemo = entry('plugin.exemplars', 'blocks-demo', {
      item: {
        title: 'Blocks demo',
        summary: `Puts one block. ${'It shows each step a member of this point takes. '.repeat(14)}`,
        files: {
          'plugin.json': JSON.stringify({
            schema: 1,
            name: 'blocks-demo',
            summary: 'Puts one block.',
            server: {
              members: [{ point: 'notes.blocks', key: 'one', module: 'b.js', export: 'b' }],
            },
          }),
          'b.js': 'export const b = () => ({ kind: "one" })',
        },
      },
    })
    const server = registryOf(
      ['notes', [declare(long), declare(forms), declare(exemplars)]],
      ['host', [longForm]],
      ['demo', [blocksDemo]],
    )
    const admission = () => ({ open: true, way: 'code' }) as const
    const text = await sighted(world({ server }), '7c1f', { admission }).text('show', {
      name: 'notes.blocks',
    })
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(4096)
    expect(text).toContain('more lines. Ask for one place on its own')
    expect(text).toContain(`\nyour code gives back: ${gives}\n`)
    expect(text).toContain('\n  blocks-demo — Puts one block. It shows each step')
    expect(text).toContain('\na member, to copy:\n  {"key":"x"}\n')
  })

  it('without one, code alone: no ports where the point names no caller', async () => {
    expect(await said(registryOf(['notes', [declare(blocks), declare(forms)]]))).toEqual([
      'plugins: open. A member gives code.',
      'plugin.json: {"schema":1,"name":"<name>","summary":"...","client":{"members":[...]},"server":{"members":[...]}} (no help call needed)',
      'your code gets no ports here: a call of this point names no caller',
    ])
  })

  it('without one, the ports of each call where the point names its caller', async () => {
    const named = contract('notes.blocks', {
      item: { kind: 'pure', fields: { kind: 'string' }, shape: { kind: 'json' } },
      caller: { argument: 1, field: 'principal' },
    })
    expect(await said(registryOf(['notes', [declare(named), declare(forms)]]))).toEqual([
      'plugins: open. A member gives code.',
      'plugin.json: {"schema":1,"name":"<name>","summary":"...","client":{"members":[...]},"server":{"members":[...]}} (no help call needed)',
      'each call of your code carries the ports of its caller: argument 2 has them as ports, opened for its principal',
    ])
  })

  it('on a point another plugin declares, says a member there may be optional and what that does', async () => {
    const admission = () => ({ open: true, way: 'code', optional: true }) as const
    const text = await sighted(
      world({ server: registryOf(['notes', [declare(blocks), declare(forms)]]) }),
      '7c1f',
      {
        admission,
      },
    ).text('show', { name: 'notes.blocks' })
    expect(text).toContain(
      '\noptional: another plugin declares this point. A member of your plugin here may write "optional": true: while this point is absent, or when it does not take that member, only that member is left out and the rest of your plugin is in effect.\n',
    )
    expect(await said(registryOf(['notes', [declare(blocks), declare(forms)]]))).not.toContainEqual(
      expect.stringMatching(/^optional:/u),
    )
  })
})

describe('show a part: a member to copy for each depth', () => {
  it('takes the example of the point of each depth, with its key set to the part', async () => {
    expect(await sighted(world()).text('show', { name: 'shell.app' })).toBe(
      [
        'done OmneExtensionPoints show',
        'shell.app   part, client   整个应用',
        '应用的全部界面。',
        'depths, shallow first:',
        '  tokens   data   member: {"point":"shell.tokens","key":"shell.app","data":{"--accent":"#1f8f4e"}}',
        '    names: OmneExtensionPoints show shell.tokens lists the 3 token names and their values now.',
        '  style    data   member: {"point":"shell.part-style","key":"shell.app","data":{"base":{"color":"red"}}}',
        '  render   code   member: {"point":"shell.part-render","key":"shell.app","module":"send.js","export":"draw"}',
        '    send.js: export const draw = host => host.default',
        'tree rev 7c1f.0',
      ].join('\n'),
    )
  })

  it('a part that keeps a depth closed says which and why, in show and in the tree (C112)', async () => {
    const gate = {
      name: 'shell.gate',
      label: '登录门',
      summary: '没登录时屏幕中间的一块',
      depths: ['tokens', 'style'] as const,
      within: null,
      closed: { why: 'no-tenant', note: 'Nobody is signed in while the gate shows.' },
    }
    const seen = sighted(world({ clients: [shell({ parts: [...shell().parts, gate] })] }))
    const shown = await seen.text('show', { name: 'shell.gate' })
    expect(shown.split('\n').slice(1, 7)).toEqual([
      'shell.gate   part, client   登录门',
      '没登录时屏幕中间的一块',
      'depths, shallow first:',
      '  tokens   data   member: {"point":"shell.tokens","key":"shell.gate","data":{"--accent":"#1f8f4e"}}',
      '    names: OmneExtensionPoints show shell.tokens lists the 3 token names and their values now.',
      '  style    data   member: {"point":"shell.part-style","key":"shell.gate","data":{"base":{"color":"red"}}}',
    ])
    expect(shown).toContain(
      '\nrender closed (no-tenant): Nobody is signed in while the gate shows.\n',
    )
    const tree = await seen.text('tree', { side: 'client' })
    expect(tree).toMatch(/shell\.gate +part +登录门 +tokens style; render closed \(no-tenant\)/u)
  })

  it.each([
    ['not JSON', 'member: shell.tokens / x'],
    ['not an object', '["shell.tokens"]'],
    ['without a key', '{"point":"shell.tokens","data":{}}'],
  ])(
    'an example whose first line is %s falls back to naming the point and where to read it',
    async (_why, example) => {
      const { dataKeys: _listed, ...named } = TOKENS
      const point = { ...named, contract: { ...named.contract, example } as Rules }
      const text = await sighted(world({ clients: [shell({ points: [point] })] })).text('show', {
        name: 'shell.app',
      })
      expect(text).toContain(
        '  tokens   data   member: {"point":"shell.tokens","key":"shell.app"}: OmneExtensionPoints show shell.tokens says what a member gives',
      )
      expect(text).not.toContain('names:')
    },
  )
})

describe('find', () => {
  it('reads Chinese as pairs of adjacent characters', async () => {
    const text = await sighted(world()).text('find', { query: '整个界面', side: 'client' })
    expect(text).toContain('shell.app   part   整个应用 — 应用的全部界面。')
  })

  it('a single Chinese character still matches as a substring', async () => {
    const text = await sighted(world()).text('find', { query: '钮', side: 'client' })
    expect(text).toContain('session.composer.send')
  })

  it('searches the rules of a point: key, gives, example and the names of its data', async () => {
    const s = sighted(world())
    expect(await s.text('find', { query: 'accent' })).toContain('shell.tokens')
    expect(await s.text('find', { query: 'directory', side: 'server' })).toContain('skill.skills')
  })

  it('nothing found points at walking the tree', async () => {
    expect(await sighted(world()).text('find', { query: 'zebra 斑马' })).toBe(
      [
        'done OmneExtensionPoints find',
        'nothing matches "zebra 斑马".',
        'Walk the tree instead: tree with depth 1 lists the hosts; then tree with under set to one of them.',
        'tree rev 7c1f.0',
      ].join('\n'),
    )
  })

  it('more than limit names the hosts of the rest', async () => {
    const lines = (await sighted(world()).text('find', { query: 'the', limit: 1 })).split('\n')
    expect(lines.slice(1, -1)).toHaveLength(2)
    expect(lines.at(-2)).toMatch(/^\d+ more match\. Narrow the words, or walk the tree under: /u)
    expect(lines.at(-2)).toContain('under: session, shell, skill, tool.')
  })

  it('finds exemplars, asset categories and handed entries, and shows exemplars using a point or port', async () => {
    const exemplarsPoint = contract('plugin.exemplars', {
      item: {
        kind: 'data',
        fields: { title: 'string', summary: 'string', files: 'object' },
        shape: { kind: 'json' },
      },
    })
    const portsPoint = contract('plugin.ports', {
      item: { kind: 'pure', fields: { make: 'function' }, shape: { kind: 'json' } },
    })
    const storagePort = entry('plugin.ports', 'storage', {
      item: {
        make: () => ({}),
        methods: {
          get: {
            takes: { kind: 'object', fields: { key: { shape: { kind: 'text' } } } },
            answers: 'done',
          },
        },
      },
    })
    const sample = entry('plugin.exemplars', 'notes-demo', {
      item: {
        title: 'Notes demo',
        summary: 'Stores notes and draws a card.',
        files: {
          'plugin.json': JSON.stringify({
            schema: 1,
            name: 'notes-demo',
            summary: 'Stores notes.',
            client: {
              members: [{ point: 'session.tool-call', key: 'Web', module: 'c.js', export: 'c' }],
            },
            server: {
              needs: ['storage'],
              members: [{ point: 'skill.skills', key: 'k', directory: 'd' }],
            },
          }),
          'c.js': 'export const c = () => null',
        },
      },
    })
    const alpha = entry('plugin.exemplars', 'alpha-demo', {
      item: {
        title: 'Alpha demo',
        summary: 'Minimal exemplar with no members.',
        files: {
          'plugin.json': JSON.stringify({ schema: 1, name: 'alpha-demo', summary: 'Minimal.' }),
        },
      },
    })
    const broken = entry('plugin.exemplars', 'broken-demo', {
      item: { title: 'Broken', summary: 'Bad json', files: { 'plugin.json': '{bad' } },
    })
    const nonText = entry('plugin.exemplars', 'nontext-demo', {
      item: { title: 'Bad', summary: 'Bad', files: { 'plugin.json': 123 } },
    })
    const nonRecord = entry('plugin.exemplars', 'arr-demo', {
      item: { title: 'Bad', summary: 'Bad', files: [] },
    })
    const badTitle = entry('plugin.exemplars', 'notitle-demo', {
      item: { title: 1, summary: 'Bad', files: {} },
    })
    const nullRaw = entry('plugin.exemplars', 'null-demo', { item: null as never })
    const server = registryOf(...serverParts(), [
      'host',
      [
        declare(exemplarsPoint),
        declare(portsPoint),
        storagePort,
        sample,
        alpha,
        broken,
        nonText,
        nonRecord,
        badTitle,
        nullRaw,
      ],
    ])
    const client = shell({
      entries: [{ name: 'ui.PageHeader', kind: 'part', says: 'Top header of a page.' }],
    })
    const s = sighted(world({ server, clients: [client] }), '7c1f', {
      protocols: () => ['notification/v2', 'board/v1'],
      categories: () => [
        {
          category: 'workflow',
          creation: 'directory',
          title: '工作流',
          summary: '多步流程',
          when: '固定流程用它',
        },
      ],
    })
    const portsWithProtocols = await s.text('show', { name: 'plugin.ports' })
    expect(portsWithProtocols).toContain('protocols served now, also borrowable in client.needs')
    expect(portsWithProtocols).toContain('  notification/v2, board/v1')
    const throwingProtocols = sighted(world({ server, clients: [client] }), '7c1f', {
      protocols: () => {
        throw new Error('down')
      },
    })
    expect(await throwingProtocols.text('show', { name: 'plugin.ports' })).not.toContain(
      'protocols served now',
    )
    expect(await s.text('find', { query: 'notes-demo' })).toContain('exemplar:notes-demo')
    expect(await s.text('find', { query: '固定流程' })).toContain('category:workflow')
    expect(await s.text('find', { query: 'PageHeader' })).toContain('ui.PageHeader')
    expect(await s.text('show', { name: 'notes-demo' })).toBe(
      [
        'done OmneExtensionPoints show',
        'notes-demo   plugin exemplar   Notes demo',
        'Stores notes and draws a card.',
        'files (2): c.js, plugin.json',
        'points: session.tool-call, skill.skills',
        'needs: storage',
        'to copy into your workspace, with OmneExtensions among your tools: export with category "plugin", name "notes-demo", dir "notes-demo"',
        'tree rev 7c1f.0',
      ].join('\n'),
    )
    expect(await s.text('show', { name: 'alpha-demo' })).toBe(
      [
        'done OmneExtensionPoints show',
        'alpha-demo   plugin exemplar   Alpha demo',
        'Minimal exemplar with no members.',
        'files (1): plugin.json',
        'to copy into your workspace, with OmneExtensions among your tools: export with category "plugin", name "alpha-demo", dir "alpha-demo"',
        'tree rev 7c1f.0',
      ].join('\n'),
    )
    expect(await s.failure('show', { name: 'broken-demo' })).toContain('to correct. name: ')
    expect(await s.text('show', { name: 'exemplar:notes-demo' })).toContain(
      'with OmneExtensions among your tools: export with category "plugin", name "notes-demo"',
    )
    const skillsShown = await s.text('show', { name: 'skill.skills' })
    expect(skillsShown).toContain('exemplars using this point')
    expect(skillsShown).toContain('  notes-demo — Stores notes and draws a card.')
    expect(skillsShown).not.toContain('alpha-demo')
    const toolsPointShown = await s.text('show', { name: 'tool.tools' })
    expect(toolsPointShown).not.toContain('exemplars using')
    const portsShown = await s.text('show', { name: 'plugin.ports' })
    expect(portsShown).toContain('  notes-demo (storage) — Stores notes and draws a card.')
    expect(portsShown).not.toContain('alpha-demo')
    const storagePortShown = await s.text('show', { name: 'plugin.ports/storage' })
    expect(storagePortShown).toContain('exemplars using port storage')
    expect(storagePortShown).toContain('  notes-demo — Stores notes and draws a card.')
    expect(storagePortShown).not.toContain('alpha-demo')
  })
})

describe('tree', () => {
  it('a server point carries its summary in the form of a client point', async () => {
    const text = await sighted(world()).text('tree', { side: 'server', under: 'skill' })
    expect(text.split('\n').slice(1, -1)).toEqual([
      'server',
      '  skill',
      '    skill.skills   point   The skills each layer holds.  [keyed-one, v1.2]',
      '      pdf-tools',
      '        pdf#1  [effective, this tenant]',
    ])
  })

  it('a node cut by depth says how many are inside it', async () => {
    const client = await sighted(world()).text('tree', { side: 'client', depth: 1 })
    expect(client).toContain('\n  session   (4 inside)\n')
    expect(client).toContain('\n  shell   (4 inside)\n')
    const server = await sighted(world()).text('tree', { side: 'server', depth: 2 })
    expect(server).toMatch(
      /\n {4}skill\.skills +point {3}The skills each layer holds\. +\[keyed-one, v1\.2\] {3}\(2 inside\)\n/u,
    )
    expect(server).toContain('[list]   (1 inside)')
    const leaf = await sighted(world()).text('tree', {
      side: 'client',
      under: 'session.composer',
      depth: 1,
    })
    expect(leaf).toContain('session.composer.send   part   发送按钮   tokens style render\n')
  })
})

describe('scopes are named, never printed raw', () => {
  const TENANT = ['tenant', '{"organization":"o1","account":"a1"}']
  const scoped = (): World =>
    world({
      scope: TENANT,
      server: registryOf(
        ...serverParts(),
        ['mine', [entry(SKILLS, 'mine', { scope: TENANT })]],
        ['wide', [entry(SKILLS, 'wide', { scope: ['tenant'] })]],
      ),
    })

  it('in tree and show', async () => {
    const s = sighted(scoped())
    const tree = await s.text('tree', { side: 'server' })
    const show = await s.text('show', { name: SKILLS })
    for (const text of [tree, show]) expect(text).not.toContain('organization')
    expect(tree).toContain('mine#1  [effective, this tenant]')
    expect(tree).toContain('wide#1  [effective, another scope]')
    expect(tree).toContain('Shell  [effective, shell#1, deployment]')
    expect(show).toContain('  skill.skills「mine」   mine#1 this tenant   [in effect]')
    expect(show).toContain('  skill.skills「wide」   wide#1 another scope   [in effect]')
  })

  it('in changes', async () => {
    const w = scoped()
    const s = sighted(w)
    s.revisions.record(registryOf(...serverParts()))
    s.revisions.record(w.server as never)
    const text = await s.text('changes', { since: '7c1f.1' })
    expect(text).not.toContain('organization')
    expect(text).toContain('mine#1 this tenant')
  })
})

describe('guide', () => {
  it('says to copy the member show gives', async () => {
    expect(await sighted(world()).text('help')).toContain(
      'show gives a member to copy for each place. Copy it and change the values; do not invent field names.',
    )
  })
})
