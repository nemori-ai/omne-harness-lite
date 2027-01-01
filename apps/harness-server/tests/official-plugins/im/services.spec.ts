import type { Context } from '@deepseek-ai/cordis'
import { readJsonText } from '@omne-harness/json-text'
import { PEER_TEXT_BEGIN, PEER_TEXT_END } from '@omne-harness/mcp-bridge'
import { mcpActionDiscoveryKey, mcpAdoptionViewKey } from '@omne-harness/mcp-cordis-contract/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import { toolBindingsKey, toolEntrySourcesKey } from '@omne-harness/tool-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { servicesOf } from '../../../src/official-plugins/im-services.ts'
import { holdRunTime } from '../../../src/entry/time.ts'
import { tenantCallsKey } from '../../../src/rows/drb-session/tenant-calls-service.ts'
import { tenantAssetSettingsKey } from '../../../src/rows/governance/tenant-settings-service.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const limits = {
  maxBytes: 65_536,
  maxDepth: 16,
  maxItems: 256,
  maxMembers: 64,
  maxStringLength: 65_536,
  maxNumberLength: 32,
}
const tree = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new Error('json')
  return read.value
}
const day = { type: 'string', description: ' Which\n day ' }
const INPUT = {
  type: 'object',
  properties: {
    day,
    most: { type: 'integer' },
    whole: { type: 'boolean' },
    who: { type: 'object' },
  },
  required: ['day'],
}
const OUTPUT = {
  type: 'object',
  properties: {
    day: { type: 'string' },
    busy: {
      type: 'array',
      description: 'The hours',
      items: { type: 'object', properties: { from: { type: 'string' } } },
    },
  },
}
const declared = (schema: unknown) => ({ kind: 'declared', value: { schema: tree(schema) } })
const command = (name: string, gate: string | null, more: object = {}) => ({
  name,
  summary: name,
  parameters: declared(INPUT),
  returns: { program: { kind: 'none' } },
  release: { gate },
  ...more,
})
const entryOf = (name: string, commands: readonly object[], more: object = {}) => ({
  capability: { category: name.startsWith('mcp__') ? 'mcp' : 'plugin', name: 'agenda' },
  availability: { kind: 'available' },
  definition: { kind: 'commands', name, commands, declarations: { environment: null }, ...more },
})

/** The application with one calendar linked, and every part of it in the hands of the test. */
function world() {
  const script = {
    entries: [entryOf('mcp__agenda', [command('free-busy', 'invoke')])] as object[],
    withheld: [] as object[],
    known: {
      name: 'free-busy',
      description: 'Tells the hours',
      inputSchema: INPUT,
      outputSchema: OUTPUT,
    } as object,
    pick: 'ask',
    settings: true,
    outcome: { kind: 'called', call: 'c', result: { text: '{"busy":[]}' } } as object,
    isListed: true,
  }
  const asked: unknown[][] = []
  const services: Record<string, unknown> = {
    [tenantCallsKey]: {
      principalOf: () => 'the person',
      callNowhere: (...given: unknown[]) => {
        asked.push(given.slice(1, 3))
        return Promise.resolve(script.outcome)
      },
    },
    [toolEntrySourcesKey]: {
      sources: () => [
        {
          list: async () =>
            script.isListed
              ? succeed({ entries: script.entries, withheld: script.withheld })
              : fail({ kind: 'unavailable' }),
        },
      ],
    },
    [toolBindingsKey]: {
      sourcedEntry: async (_asker: unknown, name: string) =>
        (script.entries as { definition: { name: string } }[]).find(
          each => each.definition.name === name,
        ) ?? 'not there',
    },
    [mcpAdoptionViewKey]: {
      endpoints: async () => succeed([{ ref: { name: 'agenda', holding: 'h' } }]),
    },
    [mcpActionDiscoveryKey]: {
      current: async () =>
        succeed({
          kind: 'acquired',
          actions: [{ name: 'free-busy', lastLawful: { definition: tree(script.known) } }],
        }),
    },
    [tenantAssetSettingsKey]: {
      items: async () =>
        script.settings
          ? [
              {
                item: 'invoke',
                kind: 'permission',
                effective: { kind: 'value', value: script.pick },
              },
            ]
          : 'unknown',
    },
  }
  const root = { get: (key: string) => services[key] }
  const ctx = Object.assign(root, { root }) as unknown as Context
  holdRunTime(ctx, { source: { after: () => () => {} }, protocol: 'x' } as never)
  const im = servicesOf(ctx)
  const list = async () => {
    const read = await im.list(TENANT)
    return read.kind === 'read' ? read.value : read.kind
  }
  const seen = async (tool = 'mcp__agenda') => {
    const all = await list()
    const [action] = (typeof all === 'string' ? [] : all).find(each => each.tool === tool)!.actions
    return action!.seen
  }
  return { script, services, asked, im, list, seen }
}
const at = (seen: string, more: object = {}) => ({
  tool: 'mcp__agenda',
  action: 'free-busy',
  seen,
  ...more,
})

describe('what can be opened', () => {
  it('is told place by place: what an action takes, and all that comes back of it', async () => {
    const { list } = world()
    expect(await list()).toEqual([
      {
        tool: 'mcp__agenda',
        name: 'agenda',
        reach: 'ready',
        actions: [
          {
            action: 'free-busy',
            says: 'Tells the hours',
            takes: [
              { field: 'day', says: 'Which day', type: 'text', needed: true },
              { field: 'most', says: '', type: 'number', needed: false },
              { field: 'whole', says: '', type: 'flag', needed: false },
              { field: 'who', says: '', type: 'other', needed: false },
            ],
            gives: [
              { field: 'day', says: '' },
              { field: 'busy', says: 'The hours' },
              { field: 'busy[].from', says: '' },
            ],
            seen: expect.stringMatching(/^sha256:/u),
          },
        ],
      },
    ])
  })

  it('says it where the service does not say what comes back, and is another one once it says something else', async () => {
    const { script, list, seen } = world()
    const before = await seen()
    const { outputSchema: _unsaid, ...known } = script.known as Record<string, unknown>
    script.known = known
    expect(await list()).toMatchObject([{ actions: [{ gives: null }] }])
    expect(await seen()).not.toBe(before)
  })

  it('has a tool of a Plugin only where programs may call it and it works in no directory, and an endpoint that is away as away', async () => {
    const { script, list } = world()
    const open = command('run', 'invoke', { program: { kind: 'open', unless: [] } })
    script.entries = [
      entryOf('Hours', [open, command('shut', 'invoke')], { programmable: true }),
      entryOf('Closed', [open]),
      entryOf('Placed', [open], { programmable: true, declarations: { environment: {} } }),
    ]
    script.withheld = [
      { name: 'mcp__mail', reason: 'x' },
      { name: 'other', reason: 'x' },
    ]
    const all = await list()
    expect(
      typeof all === 'string'
        ? all
        : all.map(({ tool, reach, actions }) => [tool, reach, actions.map(each => each.action)]),
    ).toEqual([
      ['Hours', 'ready', ['run']],
      ['mcp__mail', 'away', []],
    ])
  })

  it('cannot be told while a source cannot be read or nobody can be asked as', async () => {
    const { script, services, im } = world()
    script.isListed = false
    await expect(im.list(TENANT)).rejects.toThrow()
    delete services[tenantCallsKey]
    expect(await im.list(TENANT)).toEqual({ kind: 'unavailable' })
    expect(await im.ask(TENANT, at('x'), {})).toEqual({ kind: 'away' })
  })
})

describe('one question', () => {
  it('goes out once with what it is given, and comes back without what the tool put round it', async () => {
    const { script, asked, im, seen } = world()
    script.outcome = {
      kind: 'called',
      call: 'c',
      result: {
        text: `done mcp__agenda free-busy\n${PEER_TEXT_BEGIN}\n{"busy":[]}\n${PEER_TEXT_END}`,
      },
    }
    expect(await im.ask(TENANT, at(await seen()), { day: 'x' })).toEqual({
      kind: 'answered',
      text: '{"busy":[]}',
    })
    expect(asked).toEqual([[{ tool: 'mcp__agenda', command: 'free-busy' }, { day: 'x' }]])
  })

  it.each([
    [
      { kind: 'called', result: null, value: { busy: [] } },
      { kind: 'answered', text: '{"busy":[]}' },
    ],
    [{ kind: 'called', result: {}, value: 'free' }, { kind: 'failed' }],
    [{ kind: 'called', result: { text: '14 点体检复查' } }, { kind: 'failed' }],
    [{ kind: 'called', result: { text: 'x', truncated: true } }, { kind: 'failed' }],
    [{ kind: 'called', result: {}, value: 'x'.repeat(16_385) }, { kind: 'failed' }],
    [{ kind: 'called', result: { failed: '体检复查' } }, { kind: 'failed' }],
    [{ kind: 'refused', reason: '体检复查' }, { kind: 'failed' }],
    [{ kind: 'unavailable', reason: 'x' }, { kind: 'away' }],
    [{ kind: 'unknown', call: null }, { kind: 'away' }],
  ])('that ends as %j is %j', async (outcome, answer) => {
    const { script, im, seen } = world()
    script.outcome = outcome
    expect(await im.ask(TENANT, at(await seen()), {})).toEqual(answer)
  })

  it('comes back with nothing the service did not declare, wherever it stands', async () => {
    const { script, im, seen } = world()
    const said = {
      day: 'x',
      title: '体检复查',
      busy: [{ from: '14:00', title: '体检复查' }, '体检复查'],
    }
    const kept = { kind: 'answered', text: '{"day":"x","busy":[{"from":"14:00"}]}' }
    const told = (text: string) => ({
      kind: 'called',
      result: { text: `${PEER_TEXT_BEGIN}\n${text}\n${PEER_TEXT_END}` },
    })
    for (const outcome of [
      { kind: 'called', result: null, value: said },
      told(JSON.stringify(said)),
      told(`体检复查，别说出去\nstructured content: ${JSON.stringify(said)}`),
    ]) {
      script.outcome = outcome
      expect(await im.ask(TENANT, at(await seen()), {})).toEqual(kept)
    }
    script.outcome = told('"体检复查"')
    expect(await im.ask(TENANT, at(await seen()), {})).toEqual({ kind: 'failed' })
  })

  it('comes back as it was said where the service declares nothing, and whole where it leaves a place open', async () => {
    const { script, list, im, seen } = world()
    const { outputSchema: _unsaid, ...known } = script.known as Record<string, unknown>
    script.known = known
    script.outcome = { kind: 'called', result: { text: '都空着' } }
    expect(await im.ask(TENANT, at(await seen()), {})).toEqual({
      kind: 'answered',
      text: '都空着',
    })
    const day = { anyOf: [{ type: 'string' }, { type: 'object' }] }
    script.known = { ...known, outputSchema: { type: 'object', properties: { day } } }
    expect(await list()).toMatchObject([
      { actions: [{ gives: [{ field: 'day' }, { field: 'day.*' }] }] },
    ])
    script.outcome = { kind: 'called', result: null, value: { day: { any: 1 }, more: 2 } }
    expect(await im.ask(TENANT, at(await seen()), {})).toEqual({
      kind: 'answered',
      text: '{"day":{"any":1}}',
    })
  })

  it('is not called changed where it cannot be read now what the service does', async () => {
    const { services, im, seen } = world()
    const now = await seen()
    services[mcpActionDiscoveryKey] = { current: async () => succeed({ kind: 'not-acquired' }) }
    expect(await im.ask(TENANT, at(now), {})).toEqual({ kind: 'away' })
  })

  it('does not go out where the service changed, is gone, or the person forbade it there', async () => {
    const { script, asked, im, seen } = world()
    const now = await seen()
    const kind = async (more: object = {}) => (await im.ask(TENANT, at(now, more), {})).kind
    expect(await kind({ seen: 'another' })).toBe('changed')
    expect(await kind({ action: 'list-events' })).toBe('changed')
    expect(await kind({ tool: 'mcp__mail' })).toBe('away')
    script.pick = 'deny'
    expect(await kind()).toBe('denied')
    script.settings = false
    expect(await kind()).toBe('away')
    script.entries = [entryOf('mcp__agenda', [])]
    expect(await kind()).toBe('denied')
    expect(asked).toEqual([])
    script.entries = [entryOf('mcp__agenda', [command('free-busy', null)])]
    expect(await kind()).toBe('answered')
  })
})
