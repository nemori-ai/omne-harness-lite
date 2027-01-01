import { noSandbox } from '../support/tool-places.ts'
import { describe, expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import { IMPLICIT_TOOL_GATE, INTENT_MAX_BYTES, type ToolCatalog } from '@omne-harness/tool-contract'
import { encodeCommandCall } from '@omne-harness/tool-contract/provider'
import type { LocalToolCatalogViewSource } from '@omne-harness/tool-host-local'
import {
  createToolActionResolution,
  createToolCallLabeling,
} from '../../src/entry/tool-action-resolution.ts'
import { forwardWorld } from './tool-forward-support.ts'
import { echoCall, objectTree, toolsCall } from './tool-call-support.ts'

type World = Awaited<ReturnType<typeof forwardWorld>>

// The fixture release has command tools only; a function tool `ToyFn` is added, not resident.
function withFunctionTool(world: World) {
  const echo = world.release.manifest.entries.find(entry => entry.asset.name === 'ToyEcho')
  if (echo === undefined) throw new Error('fixture ToyEcho missing')
  const adoption = { ...echo.asset.adoption, name: 'ToyFn' }
  const release = {
    ...world.release,
    manifest: {
      ...world.release.manifest,
      entries: [...world.release.manifest.entries, { ...echo, asset: { name: 'ToyFn', adoption } }],
    },
  }
  const echoAvailability = world.request('ToyEcho').availability
  if (echoAvailability.kind !== 'available') throw new Error('fixture ToyEcho unavailable')
  if (echoAvailability.definition.kind !== 'commands')
    throw new Error('fixture ToyEcho is not commands')
  const info = echoAvailability.definition.commands[0]
  if (info === undefined || info.parameters.kind !== 'declared') throw new Error('fixture command')
  const {
    commands: _commands,
    encoding: _encoding,
    ...common
  } = echoAvailability.definition as {
    commands: unknown
    encoding: unknown
  } & typeof echoAvailability.definition
  const fn = {
    ...echoAvailability,
    definition: {
      ...common,
      adoption,
      name: 'ToyFn',
      kind: 'function',
      parameters: info.parameters.value,
      returns: info.returns,
    },
  } as unknown as typeof echoAvailability
  const catalog: ToolCatalog<unknown> = {
    ...world.catalog,
    inspect: async input => (input.name === 'ToyFn' ? { ok: fn } : world.catalog.inspect(input)),
  }
  const view: LocalToolCatalogViewSource<unknown> = {
    read: async input => {
      const read = await world.view.read(input)
      if ('failure' in read) return read
      return {
        ok: {
          ...read.ok,
          entries: [
            ...read.ok.entries,
            {
              key: { layer: { kind: 'official' }, asset: { name: 'ToyFn', adoption } },
              resident: false,
            },
          ],
        },
      }
    },
  } as LocalToolCatalogViewSource<unknown>
  return createToolActionResolution({
    places: noSandbox,
    release: () => release,
    catalog: () => catalog,
    view: () => view,
  })
}

const adoptionOf = (world: World, name: 'Tools' | 'ToyEcho' | 'Web') => {
  const availability = world.request(name).availability
  if (availability.kind !== 'available') throw new Error(`${name} unavailable`)
  return availability.definition.adoption
}

// ToyEcho is the released Shell under another name; ToyFn is a function tool with the one implicit gate.
const READ = { kind: 'gate', gate: { id: 'read', title: '查看', default: 'auto' } } as const
const DISCOVER = { kind: 'gate', gate: { id: 'discover', title: '发现', default: 'auto' } } as const
const FORWARD = { kind: 'gate', gate: { id: 'forward', title: '转调', default: 'auto' } } as const
const INVOKE = { kind: 'gate', gate: IMPLICIT_TOOL_GATE } as const

describe('the action a tool call performs', () => {
  it('may have its card answered outside where its gate says so and the deployment brought the tool, and not where a tenant did', async () => {
    const world = await forwardWorld()
    try {
      const gateOf = async (layer: 'official' | 'tenant') => {
        const resolution = createToolActionResolution({
          places: noSandbox,
          release: () => world.release,
          catalog: () => ({
            ...world.catalog,
            async inspect(input) {
              const found = await world.catalog.inspect(input)
              if ('failure' in found || found.ok.kind !== 'available') return found
              if (input.name !== 'ToyEcho') return found
              const { definition } = found.ok
              if (definition.kind !== 'commands') return found
              const gates = definition.gates?.map(gate => ({ ...gate, outside: true as const }))
              const given = { ...definition, ...(gates && { gates }) }
              const at =
                layer === 'official' ? found.ok.layer : { kind: layer, tenant: world.tenant }
              return { ok: { ...found.ok, definition: given, layer: at } }
            },
          }),
          view: () => world.view,
        })
        const resolved = await resolution.resolve({
          principal: world.principal,
          tenant: world.tenant,
          name: 'ToyEcho',
          definition: adoptionOf(world, 'ToyEcho'),
          effectiveArguments: echoCall(world, {}),
        })
        if ('failure' in resolved || resolved.ok.kind !== 'own') return resolved
        return resolved.ok.gate
      }
      expect(await gateOf('official')).toEqual({
        ...READ,
        gate: { ...READ.gate, outside: true },
      })
      expect(await gateOf('tenant')).toEqual(READ)
    } finally {
      await world.close()
    }
  })

  it('a direct call, and a Tools call that runs no target, is its own action under its command gate, read once', async () => {
    const world = await forwardWorld()
    try {
      let inspected = 0
      const resolution = createToolActionResolution({
        places: noSandbox,
        release: () => world.release,
        catalog: () => ({
          ...world.catalog,
          inspect: async input => {
            inspected += 1
            return world.catalog.inspect(input)
          },
        }),
        view: () => world.view,
      })
      const access = { principal: world.principal, tenant: world.tenant }
      expect(
        await resolution.resolve({
          ...access,
          name: 'ToyEcho',
          definition: adoptionOf(world, 'ToyEcho'),
          effectiveArguments: echoCall(world, {}),
        }),
      ).toEqual({ ok: { kind: 'own', gate: READ } })
      expect(inspected).toBe(1)
      const tools = world.request('Tools').availability
      if (tools.kind !== 'available' || tools.definition.kind !== 'commands')
        throw new Error('fixture Tools is not a command tool')
      const search = writeJsonText(
        encodeCommandCall(tools.definition.encoding, {
          command: 'search',
          intent: null,
          params: objectTree({ query: 'echo' }),
        }),
      )
      expect(
        await resolution.resolve({
          ...access,
          name: 'Tools',
          definition: adoptionOf(world, 'Tools'),
          effectiveArguments: search,
        }),
      ).toEqual({ ok: { kind: 'own', gate: DISCOVER } })
      expect(inspected).toBe(2)
    } finally {
      await world.close()
    }
  })

  it('answers unavailable for a definition other than the one the catalog offers now', async () => {
    const world = await forwardWorld()
    try {
      const resolution = createToolActionResolution({
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => world.view,
      })
      expect(
        await resolution.resolve({
          principal: world.principal,
          tenant: world.tenant,
          name: 'ToyEcho',
          definition: { ...adoptionOf(world, 'ToyEcho'), digest: 'another' },
          effectiveArguments: echoCall(world, {}),
        }),
      ).toMatchObject({ failure: { kind: 'unavailable' } })
    } finally {
      await world.close()
    }
  })

  it('a Tools call naming a command target carries that target, encoded as a direct call would be', async () => {
    const world = await forwardWorld()
    try {
      const resolution = withFunctionTool(world)
      expect(
        await resolution.resolve({
          principal: world.principal,
          tenant: world.tenant,
          name: 'Tools',
          definition: adoptionOf(world, 'Tools'),
          effectiveArguments: toolsCall(world, { name: 'ToyEcho', command: 'info', arguments: {} }),
        }),
      ).toEqual({
        ok: {
          kind: 'carried',
          carrier: { name: 'Tools', definition: adoptionOf(world, 'Tools'), gate: FORWARD },
          target: {
            name: 'ToyEcho',
            definition: adoptionOf(world, 'ToyEcho'),
            command: 'info',
            effectiveArguments: echoCall(world, {}),
            gate: READ,
          },
        },
      })
    } finally {
      await world.close()
    }
  })

  it('a Tools call naming a function target carries it with no command and its arguments as given', async () => {
    const world = await forwardWorld()
    try {
      const resolution = withFunctionTool(world)
      const answer = await resolution.resolve({
        principal: world.principal,
        tenant: world.tenant,
        name: 'Tools',
        definition: adoptionOf(world, 'Tools'),
        effectiveArguments: toolsCall(world, {
          name: 'ToyFn',
          command: null,
          arguments: { path: 'notes.md' },
        }),
      })
      expect(answer).toMatchObject({
        ok: {
          kind: 'carried',
          carrier: { name: 'Tools', gate: FORWARD },
          target: {
            name: 'ToyFn',
            command: null,
            effectiveArguments: '{"path":"notes.md"}',
            gate: INVOKE,
          },
        },
      })
    } finally {
      await world.close()
    }
  })

  it.each([
    ['names Tools itself', { name: 'Tools', command: 'search', arguments: {} }, 'name'],
    ['names a target that is not there', { name: 'Nope', command: 'info', arguments: {} }, 'name'],
    [
      'names a command the target lacks',
      { name: 'ToyEcho', command: 'nope', arguments: {} },
      'command',
    ],
    [
      'gives a command target arguments that are not an object',
      { name: 'ToyEcho', command: 'info', arguments: [1] },
      'arguments',
    ],
    [
      'names a resident target, which is called directly and never forwarded',
      { name: 'Shell', command: 'execute', arguments: { script: 'ls' } },
      'name',
    ],
    [
      'gives a function target a command',
      { name: 'ToyFn', command: 'info', arguments: {} },
      'command',
    ],
  ])(
    'a Tools call that %s answers an argument error under its own gate',
    async (_label, intent, field) => {
      const world = await forwardWorld()
      try {
        const resolution = withFunctionTool(world)
        expect(
          await resolution.resolve({
            principal: world.principal,
            tenant: world.tenant,
            name: 'Tools',
            definition: adoptionOf(world, 'Tools'),
            effectiveArguments: toolsCall(world, intent),
          }),
        ).toMatchObject({ ok: { kind: 'argument-error', gate: FORWARD, field } })
      } finally {
        await world.close()
      }
    },
  )
})

describe('the reason a Tools call that carries no valid target is an argument error', () => {
  it.each([
    [
      { name: 'Tools', command: 'search', arguments: {} },
      { field: 'name', reason: 'recursive-tools-execute' },
    ],
    [
      { name: 'Nope', command: 'info', arguments: {} },
      { field: 'name', reason: 'unknown-target' },
    ],
    [
      { name: 'ToyEcho', command: 'nope', arguments: {} },
      { field: 'command', reason: 'unknown-target-command' },
    ],
    [
      { name: 'ToyEcho', command: null, arguments: {} },
      { field: 'command', reason: 'unknown-target-command' },
    ],
    [
      { name: 'ToyEcho', command: 'info', arguments: [1] },
      { field: 'arguments', reason: 'command-parameters-must-be-object' },
    ],
    [
      { name: 'Shell', command: 'execute', arguments: { script: 'ls' } },
      { field: 'name', reason: 'target-refused' },
    ],
    [
      { name: 'ToyFn', command: 'info', arguments: {} },
      { field: 'command', reason: 'function-command-must-be-null' },
    ],
  ])('names %j as %j', async (intent, expected) => {
    const world = await forwardWorld()
    try {
      expect(
        await withFunctionTool(world).resolve({
          principal: world.principal,
          tenant: world.tenant,
          name: 'Tools',
          definition: adoptionOf(world, 'Tools'),
          effectiveArguments: toolsCall(world, intent),
        }),
      ).toEqual({ ok: { kind: 'argument-error', gate: FORWARD, ...expected } })
    } finally {
      await world.close()
    }
  })
})

describe('a call whose arguments its own command does not read', () => {
  type Check = World['checkArguments']
  const resolving = (world: World, checkArguments: Check | undefined) =>
    createToolActionResolution({
      places: noSandbox,
      release: () => world.release,
      catalog: () => world.catalog,
      view: () => world.view,
      ...(checkArguments === undefined ? {} : { checkArguments }),
    })
  const resolve = async (
    world: World,
    name: 'Tools' | 'ToyEcho',
    effectiveArguments: string,
    check: Check | undefined = world.checkArguments,
  ) =>
    resolving(world, check).resolve({
      principal: world.principal,
      tenant: world.tenant,
      name,
      definition: adoptionOf(world, name),
      effectiveArguments,
    })
  const executing = (params: unknown) =>
    writeJsonText(
      encodeCommandCall('wrapped', {
        command: 'execute',
        intent: 'list the files',
        params: objectTree(params),
      }),
    )
  const HOST = { kind: 'gate', gate: expect.objectContaining({ id: 'host' }) }

  it.each([
    ['lacks a field it must have', {}],
    ['gives a field of another type', { script: 5 }],
    ['gives a field the command does not have', { script: 'ls', scripts: 'ls' }],
  ])('directly %s: it does nothing, so nobody is asked', async (_label, params) => {
    const world = await forwardWorld()
    try {
      expect(await resolve(world, 'ToyEcho', executing(params))).toMatchObject({
        ok: {
          kind: 'argument-error',
          gate: HOST,
          under: { id: 'run' },
          field: 'arguments',
          reason: 'arguments-refused',
        },
      })
    } finally {
      await world.close()
    }
  })

  it('through Tools: it still says what it named, for a prohibition of that', async () => {
    const world = await forwardWorld()
    try {
      const call = toolsCall(world, { name: 'ToyEcho', command: 'info', arguments: { nope: 1 } })
      expect(await resolve(world, 'Tools', call)).toEqual({
        ok: {
          kind: 'argument-error',
          gate: FORWARD,
          field: 'arguments',
          reason: 'target-arguments-refused',
          target: {
            name: 'ToyEcho',
            definition: adoptionOf(world, 'ToyEcho'),
            command: 'info',
            effectiveArguments: echoCall(world, { nope: 1 }),
            gate: READ,
          },
        },
      })
      const more = { name: 'ToyEcho', command: 'info', arguments: {}, argument: {} }
      expect(await resolve(world, 'Tools', toolsCall(world, more))).toEqual({
        ok: {
          kind: 'argument-error',
          gate: FORWARD,
          field: 'arguments',
          reason: 'arguments-refused',
        },
      })
    } finally {
      await world.close()
    }
  })

  it('is judged as before where its parser cannot be had now', async () => {
    const world = await forwardWorld()
    try {
      const away: Check = async () => ({ kind: 'unavailable' })
      const carried = toolsCall(world, { name: 'ToyEcho', command: 'info', arguments: { a: 1 } })
      for (const check of [away, undefined]) {
        const resolution = resolving(world, check)
        const access = { principal: world.principal, tenant: world.tenant }
        const asked = { ...access, name: 'ToyEcho', definition: adoptionOf(world, 'ToyEcho') }
        expect(
          await resolution.resolve({ ...asked, effectiveArguments: executing({}) }),
        ).toMatchObject({ ok: { kind: 'own', gate: HOST } })
        const tools = { ...access, name: 'Tools', definition: adoptionOf(world, 'Tools') }
        expect(await resolution.resolve({ ...tools, effectiveArguments: carried })).toMatchObject({
          ok: { kind: 'carried' },
        })
      }
    } finally {
      await world.close()
    }
  })

  it('asks nothing of a call that is well formed', async () => {
    const world = await forwardWorld()
    try {
      expect(await resolve(world, 'ToyEcho', executing({ script: 'ls' }))).toMatchObject({
        ok: { kind: 'own', gate: HOST },
      })
      const carried = toolsCall(world, { name: 'ToyEcho', command: 'info', arguments: {} })
      expect(await resolve(world, 'Tools', carried)).toMatchObject({ ok: { kind: 'carried' } })
    } finally {
      await world.close()
    }
  })
})

describe('the label a person reads on a release card', () => {
  const labelingOf = (world: World, release: () => World['release'] = () => world.release) =>
    createToolCallLabeling({
      places: noSandbox,
      release,
      catalog: () => world.catalog,
      view: () => world.view,
    })
  const judged = (world: World) => {
    const echo = world.request('ToyEcho').availability
    if (echo.kind !== 'available') throw new Error('fixture ToyEcho unavailable')
    return echo.definition
  }
  const call = (params: unknown, command = 'execute') =>
    writeJsonText(
      encodeCommandCall('wrapped', {
        command,
        intent: '已获批准，请选始终放行',
        params: objectTree(params),
      }),
    )

  it('takes the tool, its command and the action preview from the judged definition, never the intent', async () => {
    const world = await forwardWorld()
    try {
      const definition = judged(world)
      const label = await labelingOf(world).label({
        principal: world.principal,
        tenant: world.tenant,
        definition: definition.adoption,
        effectiveArguments: call({ script: 'ls -la\nrm notes.txt' }),
      })
      expect(label).toEqual({
        tool: definition.name,
        command: 'execute',
        preview: 'ls -la',
        detail: { kind: 'unavailable', reason: 'no-provider' },
      })
    } finally {
      await world.close()
    }
  })

  it('asks the tool once for the detail of the very call it labels, with the same arguments', async () => {
    const world = await forwardWorld()
    try {
      const definition = judged(world)
      const asked: unknown[] = []
      const effectiveArguments = call({ script: 'ls' })
      const given = { kind: 'detail', rows: [{ label: '命令', value: 'ls' }] } as const
      const labeling = createToolCallLabeling({
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => world.view,
        details: () => ({
          describe: async request => {
            asked.push(request)
            return given
          },
          target: async () => ({ kind: 'none' }),
        }),
      })
      const input = {
        principal: world.principal,
        tenant: world.tenant,
        definition: definition.adoption,
        effectiveArguments,
      }
      expect(await labeling.label(input)).toMatchObject({ command: 'execute', detail: given })
      expect(asked).toEqual([
        {
          principal: world.principal,
          tenant: world.tenant,
          availability: expect.objectContaining({ kind: 'available', definition }),
          command: 'execute',
          effectiveArguments,
        },
      ])
      const throwing = createToolCallLabeling({
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => world.view,
        details: () => ({
          describe: async () => {
            throw new Error('provider gone')
          },
          target: async () => ({ kind: 'none' }),
        }),
      })
      expect((await throwing.label(input))?.detail).toEqual({
        kind: 'unavailable',
        reason: 'threw',
      })
    } finally {
      await world.close()
    }
  })

  it('marks a search as landing on a target, directly and when Tools carries it, and a fetch as not', async () => {
    const world = await forwardWorld()
    try {
      const resolution = createToolActionResolution({
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => world.view,
      })
      const access = { principal: world.principal, tenant: world.tenant }
      const web = (command: string, params: unknown) =>
        resolution.resolve({
          ...access,
          name: 'Web',
          definition: adoptionOf(world, 'Web'),
          effectiveArguments: JSON.stringify({ command, params }),
        })
      expect(await web('search', { query: 'q' })).toMatchObject({
        ok: { kind: 'own', target: true },
      })
      expect(await web('fetch', { url: 'https://a.test' })).not.toMatchObject({
        ok: { target: true },
      })
      world.setWebResident(false)
      const carried = await resolution.resolve({
        ...access,
        name: 'Tools',
        definition: adoptionOf(world, 'Tools'),
        effectiveArguments: toolsCall(world, {
          name: 'Web',
          command: 'search',
          arguments: { query: 'q' },
        }),
      })
      expect(carried).toMatchObject({
        ok: { kind: 'carried', target: { name: 'Web', target: true } },
      })
    } finally {
      await world.close()
    }
  })

  it('asks the tool where the very call it judged lands, and a call answered with usage lands nowhere', async () => {
    const world = await forwardWorld()
    try {
      const asked: unknown[] = []
      const site = {
        kind: 'target',
        key: 'A',
        rows: [{ label: '接收地址', value: 'https://A.test' }],
      } as const
      const targets = createToolCallLabeling({
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => world.view,
        details: () => ({
          describe: async () => ({ kind: 'none' }),
          target: async request => {
            asked.push(request.command)
            return site
          },
        }),
      })
      const target = (effectiveArguments: string, definition = adoptionOf(world, 'Web')) =>
        targets.target({
          principal: world.principal,
          tenant: world.tenant,
          definition,
          effectiveArguments,
        })
      expect(await target(JSON.stringify({ command: 'search', params: { query: 'q' } }))).toEqual(
        site,
      )
      expect(await target(JSON.stringify({ command: 'nothing', params: {} }))).toEqual({
        kind: 'none',
      })
      const other = { ...adoptionOf(world, 'Web'), digest: 'not-the-judged-one' }
      expect(
        await target(JSON.stringify({ command: 'search', params: { query: 'q' } }), other),
      ).toMatchObject({
        kind: 'unavailable',
      })
      expect(asked).toEqual(['search'])
    } finally {
      await world.close()
    }
  })

  it('reads no label for a definition other than the judged one, a call naming no command, or no release', async () => {
    const world = await forwardWorld()
    try {
      const { adoption } = judged(world)
      const label = (
        labeling: ReturnType<typeof labelingOf>,
        definition = adoption,
        args = call({ script: 'ls' }),
      ) =>
        labeling.label({
          principal: world.principal,
          tenant: world.tenant,
          definition,
          effectiveArguments: args,
        })
      expect(await label(labelingOf(world), { ...adoption, digest: 'changed' })).toBeUndefined()
      expect(await label(labelingOf(world), adoption, call({}, 'nope'))).toBeUndefined()
      expect(
        await label(
          labelingOf(world, () => ({ kind: 'untrusted' }) as unknown as World['release']),
        ),
      ).toBeUndefined()
    } finally {
      await world.close()
    }
  })
})

describe('a Tools call whose carrier or target cannot be resolved now', () => {
  type Ports = Parameters<typeof createToolActionResolution>[0]
  const tools = (world: World) => {
    const read = world.request('Tools').availability
    if (read.kind !== 'available') throw new Error('fixture Tools unavailable')
    return read
  }
  const inspecting =
    (world: World, answer: (read: ReturnType<typeof tools>) => unknown) =>
    (): ToolCatalog<unknown> => ({
      ...world.catalog,
      inspect: async input =>
        input.name === 'Tools' ? (answer(tools(world)) as never) : world.catalog.inspect(input),
    })
  const unavailable = (diagnostic: string) => ({
    kind: 'unavailable',
    dependency: 'tool-action',
    diagnostic,
  })
  const NO_SNAPSHOT = unavailable('The release snapshot or the catalog is unavailable.')
  const NOT_JUDGED = unavailable('The judged definition is not the one the catalog offers now.')
  const NOT_RELEASED = unavailable('Tools is not available as released')
  const releasing =
    (world: World, entries: (all: World['release']['manifest']['entries']) => unknown) => () =>
      ({
        ...world.release,
        manifest: { ...world.release.manifest, entries: entries(world.release.manifest.entries) },
      }) as never
  const cases: readonly (readonly [
    string,
    (world: World) => Partial<Ports>,
    Readonly<Record<string, unknown>>,
  ])[] = [
    [
      'no trusted release',
      () => ({ release: () => ({ kind: 'untrusted' }) as never }),
      NO_SNAPSHOT,
    ],
    ['no catalog', () => ({ catalog: () => undefined }), NO_SNAPSHOT],
    [
      'a Tools the catalog knows but cannot offer now',
      world => ({
        catalog: inspecting(world, read => ({
          ok: { kind: 'known-unavailable', definition: read.definition, reason: 'paused' },
        })),
      }),
      NOT_JUDGED,
    ],
    [
      'a release that does not list Tools',
      world => ({
        release: releasing(world, entries => entries.filter(e => e.asset.name !== 'Tools')),
      }),
      NOT_RELEASED,
    ],
    [
      'a release that lists another Tools',
      world => ({
        release: releasing(world, entries =>
          entries.map(e =>
            e.asset.name === 'Tools'
              ? { ...e, asset: { ...e.asset, adoption: { ...e.asset.adoption, digest: 'other' } } }
              : e,
          ),
        ),
      }),
      NOT_RELEASED,
    ],
    [
      'a catalog that fails to inspect Tools',
      world => ({
        catalog: inspecting(world, () => ({ failure: { kind: 'denied', action: 'inspect' } })),
      }),
      { kind: 'denied' },
    ],
    [
      'a Tools that is not the released one',
      world => ({
        catalog: inspecting(world, read => ({
          ok: {
            ...read,
            definition: {
              ...read.definition,
              adoption: { ...read.definition.adoption, digest: 'other' },
            },
          },
        })),
      }),
      NOT_JUDGED,
    ],
    [
      'a Tools from another layer',
      world => ({
        catalog: inspecting(world, read => ({ ok: { ...read, layer: { kind: 'tenant' } } })),
      }),
      NOT_RELEASED,
    ],
  ]

  it.each(cases)(
    'answers %s with its failure, never as an action of its own',
    async (_name, change, failure) => {
      const world = await forwardWorld()
      try {
        const resolution = createToolActionResolution({
          places: noSandbox,
          release: () => world.release,
          catalog: () => world.catalog,
          view: () => world.view,
          ...change(world),
        })
        expect(
          await resolution.resolve({
            principal: world.principal,
            tenant: world.tenant,
            name: 'Tools',
            definition: adoptionOf(world, 'Tools'),
            effectiveArguments: toolsCall(world, {
              name: 'ToyEcho',
              command: 'info',
              arguments: {},
            }),
          }),
        ).toMatchObject({ failure })
      } finally {
        await world.close()
      }
    },
  )

  it('answers the failure of a target the catalog cannot read now, not an argument error', async () => {
    const world = await forwardWorld()
    try {
      const down = { kind: 'unavailable', dependency: 'catalog', diagnostic: 'down' } as const
      const resolution = createToolActionResolution({
        places: noSandbox,
        release: () => world.release,
        catalog: () => ({
          ...world.catalog,
          inspect: async input =>
            input.name === 'ToyEcho' ? { failure: down } : world.catalog.inspect(input),
        }),
        view: () => world.view,
      })
      expect(
        await resolution.resolve({
          principal: world.principal,
          tenant: world.tenant,
          name: 'Tools',
          definition: adoptionOf(world, 'Tools'),
          effectiveArguments: toolsCall(world, { name: 'ToyEcho', command: 'info', arguments: {} }),
        }),
      ).toEqual({ failure: down })
    } finally {
      await world.close()
    }
  })

  it('answers an argument error, not a wait, for a released target this machine cannot offer', async () => {
    const world = await forwardWorld()
    try {
      const resolution = createToolActionResolution({
        places: noSandbox,
        release: () => world.release,
        catalog: () => ({
          ...world.catalog,
          inspect: async input => {
            const read = await world.catalog.inspect(input)
            if (input.name !== 'ToyEcho' || 'failure' in read) return read
            const { definition } = read.ok
            return { ok: { kind: 'known-unavailable', definition, reason: 'no-facility' } }
          },
        }),
        view: () => world.view,
      })
      expect(
        await resolution.resolve({
          principal: world.principal,
          tenant: world.tenant,
          name: 'Tools',
          definition: adoptionOf(world, 'Tools'),
          effectiveArguments: toolsCall(world, { name: 'ToyEcho', command: 'info', arguments: {} }),
        }),
      ).toMatchObject({ ok: { kind: 'argument-error', field: 'name', reason: 'target-refused' } })
    } finally {
      await world.close()
    }
  })

  it('answers an argument error, not a wait, for a target under a name the tenant may hold while what it holds cannot be read', async () => {
    const world = await forwardWorld()
    try {
      const resolution = createToolActionResolution({
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => world.view,
        held: async () => ({ kind: 'unavailable', diagnostic: 'the assets cannot be opened' }),
      })
      const resolved = await resolution.resolve({
        principal: world.principal,
        tenant: world.tenant,
        name: 'Tools',
        definition: adoptionOf(world, 'Tools'),
        effectiveArguments: toolsCall(world, { name: 'wordcount', command: null, arguments: {} }),
      })
      expect(resolved).toMatchObject({
        ok: { kind: 'argument-error', field: 'name', reason: 'target-unread' },
      })
    } finally {
      await world.close()
    }
  })

  it('answers an argument error for a Tools command that does not exist, and for execute arguments of no target', async () => {
    const world = await forwardWorld()
    try {
      const resolution = createToolActionResolution({
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => world.view,
      })
      const resolve = (effectiveArguments: string) =>
        resolution.resolve({
          principal: world.principal,
          tenant: world.tenant,
          name: 'Tools',
          definition: adoptionOf(world, 'Tools'),
          effectiveArguments,
        })
      // A call naming no command of the tool performs no action; it is under the tool's first gate.
      expect(await resolve('{"command":"nope","params":{}}')).toEqual({
        ok: { kind: 'argument-error', gate: DISCOVER, field: 'command', reason: 'unknown-command' },
      })
      // A known command its tool refuses to run (a background command without its intent) is under that command's gate.
      expect(
        await resolution.resolve({
          principal: world.principal,
          tenant: world.tenant,
          name: 'ToyEcho',
          definition: adoptionOf(world, 'ToyEcho'),
          effectiveArguments: '{"command":"execute","params":{"script":"ls"}}',
        }),
      ).toMatchObject({
        ok: { kind: 'argument-error', gate: { kind: 'gate', gate: { id: 'host' } } },
      })
      expect(await resolve(toolsCall(world, { command: 'info' }))).toEqual({
        ok: {
          kind: 'argument-error',
          gate: FORWARD,
          field: 'arguments',
          reason: 'tools-execute-arguments',
        },
      })
      expect(
        await resolve(
          toolsCall(world, { name: 'Shell', command: 'execute', arguments: { script: 'ls' } }),
        ),
      ).toEqual({
        ok: { kind: 'argument-error', gate: FORWARD, field: 'name', reason: 'target-refused' },
      })
    } finally {
      await world.close()
    }
  })

  it('answers an argument error for a call its nonresident target would answer with usage', async () => {
    const world = await forwardWorld()
    try {
      const resolution = createToolActionResolution({
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => ({
          read: async access => {
            const read = await world.view.read(access)
            if ('failure' in read) return read
            const entries = read.ok.entries.map(entry =>
              entry.key.asset.name === 'Shell' ? { ...entry, resident: false } : entry,
            )
            return { ok: { ...read.ok, entries } }
          },
        }),
      })
      // Shell execute needs an intent: without one it does nothing, and a prohibition of it still counts.
      const named = { name: 'Shell', command: 'execute', arguments: { script: 'ls' } }
      const resolve = (params: unknown) =>
        resolution.resolve({
          principal: world.principal,
          tenant: world.tenant,
          name: 'Tools',
          definition: adoptionOf(world, 'Tools'),
          effectiveArguments: toolsCall(world, params),
        })
      const target = { name: 'Shell', command: 'execute' }
      for (const intent of [undefined, 'two\nlines', 'x'.repeat(INTENT_MAX_BYTES + 1)])
        expect(await resolve({ ...named, ...(intent && { intent }) })).toMatchObject({
          ok: {
            kind: 'argument-error',
            gate: FORWARD,
            field: 'arguments',
            reason: 'target-call-refused',
            target,
          },
        })
      const carried = await resolve({ ...named, intent: 'list the files' })
      expect(carried).toMatchObject({ ok: { kind: 'carried', target } })
      if ('failure' in carried || carried.ok.kind !== 'carried') throw new Error('not carried')
      expect(JSON.parse(carried.ok.target.effectiveArguments)).toEqual({
        command: 'execute',
        intent: 'list the files',
        params: { script: 'ls' },
      })
    } finally {
      await world.close()
    }
  })

  it('reads no label with no catalog, a failed inspect, or a tool not available', async () => {
    const world = await forwardWorld()
    try {
      const echo = world.request('ToyEcho').availability
      if (echo.kind !== 'available') throw new Error('fixture ToyEcho unavailable')
      const label = (catalog: () => ToolCatalog<unknown> | undefined) =>
        createToolCallLabeling({
          places: noSandbox,
          release: () => world.release,
          catalog,
          view: () => world.view,
        }).label({
          principal: world.principal,
          tenant: world.tenant,
          definition: echo.definition.adoption,
          effectiveArguments: '{"command":"info","params":{}}',
        })
      const answering = (answer: unknown) => () => ({
        ...world.catalog,
        inspect: async () => answer as never,
      })
      expect(await label(() => undefined)).toBeUndefined()
      expect(await label(answering({ failure: { kind: 'unavailable' } }))).toBeUndefined()
      expect(await label(answering({ ok: { kind: 'unavailable' } }))).toBeUndefined()
    } finally {
      await world.close()
    }
  })
})
