import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PortCaller } from '@omne-harness/plugin-host-local'
import type { PortData } from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'
import {
  withinAsked,
  type AskedDirectoryPorts,
} from '../../../src/rows/workspace/asked-directory.ts'

const TENANT =
  '{"organization":"org_0123456789abcdefghjkmnpqrs","account":"acc_0123456789abcdefghjkmnpqrs"}'
const HERE = 'wsi_here'
const root = realpathSync(mkdtempSync(join(tmpdir(), 'asked-directory-')))
for (const path of ['docs/drafts', 'docs/old', 'é'])
  mkdirSync(join(root, path), { recursive: true })

type Given = Readonly<{
  asked?: PortCaller['asked'] | null
  operations?: AskedDirectoryPorts['operationsOf']
  rootOf?: AskedDirectoryPorts['rootOf']
  held?: readonly string[]
  declared?: Readonly<Record<string, string>>
  finding?: Readonly<{ skipped?: readonly object[]; answer?: object }>
}>
const operation = {
  name: 'backlinks',
  says: 's',
  tool: 'vault__backlinks',
  command: 'run',
  effect: 'internal',
  requires: [],
  paths: [],
  fills: { instance: 'instance', directory: 'vault' },
} as const
const calling = (args: object, tool = 'vault__backlinks') => ({
  tool,
  command: 'run',
  arguments: args,
})

/** The whole instance, three hits to a page. */
function contentsOf({
  held = [],
  declared = { docs: 'vault' },
  finding = {},
}: Given): AskedDirectoryPorts['contents'] {
  const text = new TextEncoder().encode(JSON.stringify({ conventions: declared }))
  return {
    read: async ({ path }) =>
      path === '.omne/workspace.json'
        ? {
            kind: 'read',
            value: { version: 'sha256:0', bytes: text.length, from: 0, part: text },
          }
        : { kind: 'absent' },
    find: async ({ path: below }, asked) => {
      if (finding.answer !== undefined) return finding.answer as never
      const { name } = asked.pattern as { name: string }
      const all = held
        .filter(path => path.startsWith(`${below}/`))
        .filter(path => path.toLowerCase().includes(name.toLowerCase()))
      const from = asked.after === undefined ? 0 : all.indexOf(asked.after.path) + 1
      const hits = all.slice(from, from + 3).map(path => ({ path, kind: 'file', line: null }))
      const more = from + 3 < all.length
      const end = more
        ? { kind: 'more', after: { path: hits.at(-1)!.path }, stopped: 'hits' }
        : { kind: 'all' }
      return { kind: 'read', value: { hits, skipped: finding.skipped ?? [], end } } as never
    },
  }
}

/** A port that gives whatever it is asked for, bounded for one call, and what reached it. */
function port(given: Given = {}) {
  const reached: unknown[] = []
  const asked = 'asked' in given ? given.asked : calling({ instance: HERE, vault: 'docs/drafts' })
  const lent = withinAsked(
    () => ({
      list: async input => {
        reached.push(['list', input])
        const entries = [{ name: 'docs' }, { name: 'notes' }]
        return { outcome: 'done', value: { entries, skipped: [], next: 'more' } }
      },
      find: async input => {
        reached.push(['find', input])
        return { outcome: 'done', value: { hits: [] } }
      },
      read: async input => {
        reached.push(['read', input])
        const { paths } = input as { paths: string[] }
        const files = paths.slice(0, 2).map(path => ({ path, kind: 'read' }))
        return { outcome: 'done', value: { files, rest: paths.slice(2) } }
      },
    }),
    {
      operationsOf: given.operations ?? (() => [operation]),
      rootOf: given.rootOf ?? (async () => ({ root, rootIdentity: '1:2' }) as never),
      interpreterOf: (_, convention) => (convention === 'vault' ? 'vault' : null),
      contents: contentsOf(given),
    },
  )({
    principal: 'alice',
    tenant: TENANT,
    plugin: 'vault',
    ...(asked == null ? {} : { asked }),
  })
  const ask = (method: 'list' | 'find' | 'read', input: PortData) => lent[method]!(input)
  return { ask, reached }
}
const OUTSIDE = /^outside: .* is not in docs\/drafts, which this call was made for$/u

describe('the files a tool may read when its call says where to look', () => {
  it('are those below that directory of that instance: others are refused before the port is asked', async () => {
    const { ask, reached } = port()
    for (const path of ['docs', 'docs/old', '.', 'docs/drafts-2', 'docs/drafts/../old', 'DOCS/old'])
      for (const method of ['list', 'find'] as const)
        expect(await ask(method, { path })).toMatchObject({
          outcome: 'refused',
          reason: expect.stringMatching(OUTSIDE),
        })
    expect(reached).toEqual([])
    expect(await ask('list', { path: 'docs/drafts/a' })).toMatchObject({ outcome: 'done' })
    expect(await ask('find', { path: 'docs/drafts', text: 'x' })).toEqual({
      outcome: 'done',
      value: { hits: [] },
    })
    expect(reached).toEqual([
      ['list', { path: 'docs/drafts/a', instance: HERE }],
      ['find', { path: 'docs/drafts', text: 'x', instance: HERE }],
    ])
  })

  it('come in the order asked, with those outside named as refused and those not reached yet still to ask', async () => {
    const { ask } = port()
    const paths = [
      'docs/old/x.md',
      'docs/drafts/a.md',
      'b.md',
      'docs/drafts/b.md',
      'docs/drafts/c.md',
    ]
    const refused = (path: string) => ({ path, kind: 'refused', reason: 'outside' })
    const read = (path: string) => ({ path, kind: 'read' })
    expect(await ask('read', { paths })).toEqual({
      outcome: 'done',
      value: {
        files: [
          refused('docs/old/x.md'),
          read('docs/drafts/a.md'),
          refused('b.md'),
          read('docs/drafts/b.md'),
        ],
        rest: ['docs/drafts/c.md'],
      },
    })
    const none = port()
    expect(await none.ask('read', { paths: ['b.md'] })).toEqual({
      outcome: 'done',
      value: { files: [refused('b.md')], rest: [] },
    })
    expect(none.reached).toEqual([])
  })

  it('stand in that directory alone when the tool asks which directories it may read', async () => {
    expect(await port().ask('list', {})).toEqual({
      outcome: 'done',
      value: { entries: [{ name: 'docs/drafts', kind: 'directory' }], skipped: [], next: null },
    })
    const elsewhere = port({ asked: calling({ instance: HERE, vault: 'src' }) })
    expect(await elsewhere.ask('list', {})).toMatchObject({
      value: { entries: [{ name: 'docs' }, { name: 'notes' }] },
    })
  })

  it.each<[string, Given, boolean | null]>([
    ['is elsewhere in the directory declared', { held: ['docs/old/Prices.md'] }, true],
    [
      'comes after many that only have it in their name',
      { held: [...[1, 2, 3, 4, 5].map(n => `docs/a/${n}-prices.md`), 'docs/z/prices.md'] },
      true,
    ],
    ['is where it may look', { held: ['docs/drafts/prices.md'] }, false],
    ['is part of another name alone', { held: ['docs/old/old-prices.md'] }, false],
    ['is outside of what is declared', { held: ['src/prices.md'] }, false],
    [
      'is where another convention is declared',
      { held: ['docs/code/prices.md'], declared: { docs: 'vault', 'docs/code': 'code' } },
      false,
    ],
    [
      'is in the directory asked for, which is the one declared',
      { held: ['docs/old/prices.md'], asked: calling({ instance: HERE, vault: 'docs' }) },
      false,
    ],
    ['may be where it did not look', { finding: { skipped: [{ why: 'x' }] } }, null],
    [
      'cannot be looked for',
      { finding: { answer: { kind: 'unavailable', diagnostic: 'x' } } },
      null,
    ],
    ['is of a directory no longer declared', { declared: {} }, null],
    ['is of a workspace that is not there', { rootOf: async () => null }, null],
  ])(
    'tell of a name they were searched for whether it is outside, and not where: it %s',
    async (_, given, outside) => {
      const { ask } = port(given)
      const path = given.asked === undefined ? 'docs/drafts' : 'docs'
      expect(await ask('find', { path, name: 'prices.md' })).toEqual({
        outcome: 'done',
        value: { hits: [], outside },
      })
    },
  )

  it('are of no other instance than the one it says', async () => {
    const { ask, reached } = port()
    expect(await ask('list', { path: 'docs/drafts', instance: 'wsi_other' })).toEqual({
      outcome: 'refused',
      reason: `outside: this call was made for the instance ${HERE}`,
    })
    expect(reached).toEqual([])
  })

  it.runIf(process.platform === 'darwin')(
    'are told by the directory on the disk where two spellings are one directory',
    async () => {
      const { ask } = port()
      expect(await ask('list', { path: 'Docs/DRAFTS/a' })).toMatchObject({ outcome: 'done' })
      const accent = port({ asked: calling({ instance: HERE, vault: 'é' }) })
      expect(await accent.ask('list', { path: 'e\u0301/a' })).toMatchObject({ outcome: 'done' })
      const away = port({ rootOf: async () => null })
      expect(await away.ask('list', { path: 'Docs/drafts' })).toMatchObject({ outcome: 'refused' })
    },
  )

  it.each<[string, Given]>([
    ['it is no call of a tool', { asked: null }],
    ['its tool is no operation of a convention', { asked: calling({}, 'vault__other') }],
    ['it does not say in which instance', { asked: calling({ vault: 'docs/drafts' }) }],
    ['it does not say which directory', { asked: calling({ instance: HERE }) }],
  ])('are whatever the port gives when %s', async (_, given) => {
    const { ask, reached } = port(given)
    expect(await ask('list', { path: 'docs/old' })).toMatchObject({ outcome: 'done' })
    expect(reached).toEqual([['list', { path: 'docs/old' }]])
  })

  it('are none while what the conventions bring cannot be read', async () => {
    const { ask, reached } = port({
      operations: () => {
        throw new Error('away')
      },
    })
    expect(await ask('read', { paths: ['docs/drafts/a.md'] })).toMatchObject({
      outcome: 'unavailable',
    })
    expect(reached).toEqual([])
  })
})
