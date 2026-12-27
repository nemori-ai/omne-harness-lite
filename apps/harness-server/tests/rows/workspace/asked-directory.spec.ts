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
  declared?: Readonly<Record<string, string>>
  /** What the port itself says it may read. */
  told?: readonly string[]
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

function contentsOf({ declared = { docs: 'vault' } }: Given): AskedDirectoryPorts['contents'] {
  const text = new TextEncoder().encode(JSON.stringify({ conventions: declared }))
  return {
    read: async ({ path }) =>
      path === '.omne/workspace.json'
        ? {
            kind: 'read',
            value: { version: 'sha256:0', bytes: text.length, from: 0, part: text },
          }
        : { kind: 'absent' },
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
        const entries = (given.told ?? ['docs', 'notes']).map(name => ({ name }))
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

  it.each<[string, Given, string]>([
    ['a part of it is asked for', {}, 'docs'],
    ['a part of it is asked for and the port may read no more than that', { told: [] }, 'docs'],
    ['all of it is asked for', { asked: calling({ instance: HERE, vault: 'docs' }) }, 'docs'],
    [
      'it is declared in a vault of its own',
      { declared: { '.': 'vault', 'docs/drafts': 'vault' } },
      'docs/drafts',
    ],
  ])(
    'stand in the directory that is declared, which the tool is told when %s',
    async (_, given, declared) => {
      const { ask, reached } = port(given)
      expect(await ask('list', {})).toEqual({
        outcome: 'done',
        value: { entries: [{ name: declared, kind: 'directory' }], skipped: [], next: null },
      })
      expect(reached).toEqual([['list', { instance: HERE }]])
    },
  )

  it.each<[string, Given]>([
    ['nothing is declared over it', { asked: calling({ instance: HERE, vault: 'src' }) }],
    ['another convention is', { declared: { docs: 'vault', 'docs/drafts': 'code' } }],
    ['the workspace is not there', { rootOf: async () => null }],
  ])('stand where the port says when %s', async (_, given) => {
    expect(await port(given).ask('list', {})).toMatchObject({
      value: { entries: [{ name: 'docs' }, { name: 'notes' }] },
    })
  })

  it('are searched by a name with nothing told of what is outside', async () => {
    expect(await port().ask('find', { path: 'docs/drafts', name: 'prices.md' })).toEqual({
      outcome: 'done',
      value: { hits: [] },
    })
  })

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
