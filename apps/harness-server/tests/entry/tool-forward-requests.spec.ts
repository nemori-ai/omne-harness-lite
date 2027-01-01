import type { ToolInvokeRequest } from '@omne-harness/tool-contract'
import { noSandbox } from '../support/tool-places.ts'
import { describe, expect, it } from 'vitest'
import { succeed } from '@omne-harness/operation-result'
import { commandArguments } from '@omne-harness/tool-contract/provider'
import {
  createForwardTargetRequests,
  isReleaseToolsRequest,
  resolveForwardTarget,
  type ForwardRequestPorts,
} from '../../src/entry/tool-forward-requests.ts'
import { tree } from '../rows/tool-host/support.ts'
import { forwardWorld } from './tool-forward-support.ts'

/** What the settings say of calls: nothing is set here. */
const READS = {
  operatorSettings: () => ({}),
  tenantSettings: async () => succeed({}),
}

describe('trusted forwarding target preparation', () => {
  it('uses the target encoding and settings, preserving every parent ceiling', async () => {
    const world = await forwardWorld()
    try {
      const prepare = createForwardTargetRequests({
        ...READS,
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => world.view,
      })
      const result = await prepare(world.parent, {
        name: 'ToyEcho',
        command: 'info',
        arguments: tree({}),
      })
      if ('failure' in result) throw new Error(JSON.stringify(result))
      const target = result.ok
      expect(target.command).toBe('info')
      const echo = world.request('ToyEcho').availability.definition
      expect(target.availability).toMatchObject({ definition: echo.adoption, name: echo.name })
      expect(commandArguments(echo, target.command, target.arguments)).toMatchObject({
        ok: { effective: '{}' },
      })
      for (const key of [
        'context',
        'workspace',
        'resources',
        'scope',
        'requesterScope',
        'limits',
        'mode',
      ] as const)
        expect(target[key]).toEqual(world.parent.request[key])
      expect(target.settings).toEqual(world.request('ToyEcho').settings)
      expect(target).not.toHaveProperty('environment')
      expect(target.batchDecision).toBeNull()
      expect(target).not.toHaveProperty('invocation')
      // A parent pinned to no directory gives its target none: the member is absent.
      expect(target).not.toHaveProperty('directory')
      const directory = { path: '/srv/blog', roots: [] }
      const pinned = { ...world.parent, request: { ...world.parent.request, directory } }
      const inherited = await prepare(pinned, {
        name: 'ToyEcho',
        command: 'info',
        arguments: tree({}),
      })
      if ('failure' in inherited) throw new Error(JSON.stringify(inherited))
      expect(inherited.ok.directory).toEqual(directory)
    } finally {
      await world.close()
    }
  })
  it('refuses every resident target, including a target admitted after the first preparation', async () => {
    const world = await forwardWorld()
    try {
      const prepare = createForwardTargetRequests({
        ...READS,
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => world.view,
      })
      for (const name of ['Files', 'Shell'])
        expect(
          await prepare(world.parent, { name, command: 'help', arguments: tree({}) }),
        ).toMatchObject({
          failure: { kind: 'denied', action: 'resident-tools-require-direct-call' },
        })
      expect(
        await prepare(world.parent, { name: 'ToyEcho', command: 'info', arguments: tree({}) }),
      ).toHaveProperty('ok')
      world.setToyResident(true)
      expect(
        await prepare(world.parent, { name: 'ToyEcho', command: 'info', arguments: tree({}) }),
      ).toMatchObject({ failure: { kind: 'denied' } })
    } finally {
      await world.close()
    }
  })
  it('sends a call on to an entry of a source only when its command is still under the gate that was judged', async () => {
    const world = await forwardWorld()
    try {
      const found = world.request('ToyEcho').availability
      const adoption = { ...found.definition.adoption, name: 'probe__echo' }
      const definition = { ...found.definition, adoption, name: 'probe__echo' }
      const layer = { kind: 'tenant', tenant: world.tenant }
      const availability = { ...found, definition, layer } as typeof found
      const asked: unknown[] = []
      const send = (stands: boolean) =>
        createForwardTargetRequests({
          ...READS,
          places: noSandbox,
          release: () => world.release,
          catalog: () => ({
            ...world.catalog,
            inspect: async () => ({ ok: availability }) as never,
          }),
          view: () => world.view,
          sourced: () => ({
            owns: (_access, name) => name.startsWith('probe__'),
            entry: () =>
              ({
                capability: { category: 'plugin', name: 'probe' },
                definition,
                executor: 'executor' in found ? found.executor : null,
                availability: { kind: 'available' },
              }) as never,
            look: () => Promise.reject(new Error('only a call that waited asks its source')),
          }),
          admitted: (consumer, target, match) => {
            asked.push([consumer, target.definition.name, target.gate, match])
            return stands
          },
        })(world.parent, { name: 'probe__echo', command: 'info', arguments: tree({}) })
      expect(await send(true)).toHaveProperty('ok')
      expect(await send(false)).toMatchObject({
        failure: { kind: 'invalid', reason: 'target-changed-after-admission' },
      })
      const gate = { kind: 'gate', gate: expect.objectContaining({ id: expect.any(String) }) }
      const judged = [world.parent.request.consumer, 'probe__echo', gate, 'same-gate']
      expect(asked).toEqual([judged, judged])
    } finally {
      await world.close()
    }
  })
  it('refuses name-only parent impersonation, recursive forwarding and missing catalog', async () => {
    const world = await forwardWorld()
    try {
      const original = world.parent.request
      expect(isReleaseToolsRequest(world.release, original)).toBe(true)
      expect(
        isReleaseToolsRequest(world.release, {
          ...original,
          availability: {
            ...original.availability,
            definition: {
              ...original.availability.definition,
              adoption: { ...original.availability.definition.adoption, digest: 'forged' },
            },
          },
        }),
      ).toBe(false)
      const prepare = createForwardTargetRequests({
        ...READS,
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => world.view,
      })
      expect(
        await prepare(world.parent, { name: 'Tools', command: 'help', arguments: tree({}) }),
      ).toMatchObject({ failure: { kind: 'invalid' } })
      expect(
        await prepare(world.parent, { name: 'ToyEcho', command: null, arguments: tree({}) }),
      ).toMatchObject({ failure: { kind: 'invalid' } })
      expect(
        await createForwardTargetRequests({
          ...READS,
          places: noSandbox,
          release: () => world.release,
          catalog: () => undefined,
          view: () => world.view,
        })(world.parent, { name: 'ToyEcho', command: 'info', arguments: tree({}) }),
      ).toMatchObject({ failure: { kind: 'unavailable' } })
    } finally {
      await world.close()
    }
  })
})

describe('the reasons a target of a Tools execute call is refused', () => {
  const echo = (command: string | null, args: unknown = {}) => ({
    name: 'ToyEcho',
    command,
    arguments: tree(args),
  })
  const waiting = (diagnostic: string) => ({
    failure: { kind: 'unavailable', dependency: 'tools-target', diagnostic },
  })
  const refused = (field: string, reason: string) => ({
    failure: { kind: 'invalid', field, reason },
  })

  it('names the dependency that is missing, and the field and reason of an intent it cannot carry', async () => {
    const world = await forwardWorld()
    try {
      const ports: ForwardRequestPorts = {
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => world.view,
      }
      const access = { principal: world.principal, tenant: world.tenant }
      const resolve = (given: typeof ports, intent: ReturnType<typeof echo>) =>
        resolveForwardTarget(given, access, intent)
      expect(
        await resolve(
          { ...ports, release: () => ({ kind: 'unavailable', diagnostic: 'x' }) },
          echo('info'),
        ),
      ).toEqual(waiting('The release snapshot is unavailable.'))
      expect(await resolve(ports, { ...echo('help'), name: 'Tools' })).toEqual(
        refused('name', 'recursive-tools-execute'),
      )
      expect(await resolve(ports, { ...echo('info'), name: 'Nope' })).toEqual(
        refused('name', 'unknown-target'),
      )
      expect(await resolve({ ...ports, catalog: () => undefined }, echo('info'))).toEqual(
        waiting('The target catalog is unavailable.'),
      )
      expect(await resolve(ports, echo(null))).toEqual(refused('command', 'unknown-target-command'))
      expect(await resolve(ports, echo('nope'))).toEqual(
        refused('command', 'unknown-target-command'),
      )
      expect(
        await resolve(ports, { ...echo('info'), arguments: { kind: 'string', value: 'x' } }),
      ).toEqual(refused('arguments', 'command-parameters-must-be-object'))
      const found = await resolve(ports, echo('info'))
      if ('failure' in found) throw new Error(JSON.stringify(found.failure))
      expect(found.ok.capability).toEqual({ category: 'tool', name: 'ToyEcho' })
      expect(found.ok.availability.definition.name).toBe('ToyEcho')
      expect(JSON.parse(found.ok.effective)).toMatchObject({ command: 'info' })
    } finally {
      await world.close()
    }
  })

  it('passes a failure of the catalog on as it came, and refuses a target that is not the released one', async () => {
    const world = await forwardWorld()
    try {
      const ports: ForwardRequestPorts = {
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => world.view,
      }
      const access = { principal: world.principal, tenant: world.tenant }
      const failing = { kind: 'denied', action: 'inspect' } as const
      expect(
        await resolveForwardTarget(
          {
            ...ports,
            catalog: () => ({ ...world.catalog, inspect: async () => ({ failure: failing }) }),
          },
          access,
          echo('info'),
        ),
      ).toEqual({ failure: failing })
      const available = world.request('ToyEcho').availability
      if (available.kind !== 'available') throw new Error('fixture ToyEcho unavailable')
      const other = {
        ...available,
        definition: {
          ...available.definition,
          adoption: { ...available.definition.adoption, digest: 'other' },
        },
      }
      const answering = (inspected: object) =>
        resolveForwardTarget(
          {
            ...ports,
            catalog: () =>
              ({ ...world.catalog, inspect: async () => ({ ok: inspected }) }) as never,
          },
          access,
          echo('info'),
        )
      for (const inspected of [
        other,
        { ...available, layer: { kind: 'workspace' } },
        { ...available, executor: { ...available.executor, digest: 'other' } },
      ])
        expect(await answering(inspected)).toEqual(
          waiting('The exact target release adoption is unavailable.'),
        )
      const { definition } = available
      expect(
        await answering({ kind: 'known-unavailable', definition, reason: 'no-facility' }),
      ).toEqual({ failure: { kind: 'denied', action: 'target-unavailable' } })
    } finally {
      await world.close()
    }
  })

  it('refuses a target when the current view of the catalog is not there or does not include it', async () => {
    const world = await forwardWorld()
    try {
      const access = { principal: world.principal, tenant: world.tenant }
      const ports = {
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
      }
      expect(
        await resolveForwardTarget({ ...ports, view: () => undefined }, access, echo('info')),
      ).toEqual({
        failure: {
          kind: 'unavailable',
          dependency: 'toolCatalogView',
          diagnostic: 'The current target view is absent.',
        },
      })
      const empty = { read: async () => ({ ok: { entries: [] } }) } as never
      expect(
        await resolveForwardTarget({ ...ports, view: () => empty }, access, echo('info')),
      ).toEqual({
        failure: { kind: 'denied', action: 'target-not-included' },
      })
    } finally {
      await world.close()
    }
  })
})

describe('the line that says why a target is called', () => {
  type Asked = Readonly<{ name: string; command: string; arguments?: unknown }>
  const prepared = async (params: Asked, said?: string) => {
    const world = await forwardWorld()
    try {
      const text = JSON.stringify({ command: 'execute', intent: said, params })
      const request = {
        ...world.parent.request,
        command: 'execute',
        arguments: { original: text, effective: text, complete: true },
      }
      const { name, command, arguments: given = {} } = params
      return await createForwardTargetRequests({
        ...READS,
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => world.view,
      })({ ...world.parent, request }, { name, command, arguments: tree(given) })
    } finally {
      await world.close()
    }
  }
  const execute = { name: 'ToyEcho', command: 'execute', arguments: { script: 'ls' } }

  it('is that of the Tools call, and goes with a command that can run in the background and into its label', async () => {
    const made = await prepared(execute, 'list the files')
    if ('failure' in made) throw new Error(JSON.stringify(made.failure))
    expect(made.ok.label.intent).toBe('list the files')
    expect(JSON.parse(made.ok.arguments.effective)).toEqual({
      command: 'execute',
      intent: 'list the files',
      params: { script: 'ls' },
    })
  })

  it('is asked for by name when it is missing', async () => {
    const refused = (reason: string) => ({ failure: { kind: 'invalid', field: 'intent', reason } })
    expect(await prepared(execute)).toEqual(
      refused(
        'ToyEcho execute needs it: one line saying why you make this call, beside command and outside params',
      ),
    )
  })

  it('does not go with a command that stays in front', async () => {
    const made = await prepared({ name: 'ToyEcho', command: 'info' }, 'use a tool')
    if ('failure' in made) throw new Error(JSON.stringify(made.failure))
    expect(made.ok.label.intent).toBeNull()
    expect(JSON.parse(made.ok.arguments.effective)).toEqual({ command: 'info', params: {} })
  })
})

describe('how a target goes', () => {
  const prepared = async (
    name: 'ToyEcho' | 'Code',
    args: Record<string, unknown>,
    ports: Partial<Parameters<typeof createForwardTargetRequests>[0]> = {},
    {
      limits,
      ...label
    }: Readonly<{
      limits?: ToolInvokeRequest['limits']
      openedIn?: NonNullable<ToolInvokeRequest['label']['openedIn']>
    }> = {},
  ) => {
    const world = await forwardWorld()
    try {
      const { request } = world.parent
      const text = JSON.stringify({ command: 'execute', intent: 'run it', params: {} })
      const nothing = {
        concurrency: null,
        scopeBudget: null,
        foregroundMs: null,
        backgroundAfterMs: null,
      }
      const view = world.view
      const made = await createForwardTargetRequests({
        ...READS,
        places: noSandbox,
        release: () => world.release,
        catalog: () => world.catalog,
        view: () => ({
          read: async access => {
            const read = await view.read(access)
            if ('failure' in read) return read
            const entries = read.ok.entries.map(entry => ({
              ...entry,
              resident: entry.key.asset.name === name ? false : entry.resident,
            }))
            return { ok: { ...read.ok, entries } }
          },
        }),
        ...ports,
      })(
        {
          ...world.parent,
          request: {
            ...request,
            label: { ...request.label, ...label },
            command: 'execute',
            arguments: { original: text, effective: text, complete: true },
            limits: limits ?? nothing,
          },
        },
        { name, command: 'execute', arguments: tree(args) },
      )
      if ('failure' in made) throw new Error(JSON.stringify(made.failure))
      return made.ok
    } finally {
      await world.close()
    }
  }
  const held = {
    tenantSettings: async () => succeed({ backgroundAfterMs: 7, foregroundMs: 9 }),
  }

  it('waits as its own arguments ask, as a direct call does', async () => {
    const mode = async (args: object) => (await prepared('ToyEcho', { script: 'ls', ...args })).mode
    expect(await mode({})).toBe('foreground')
    expect(await mode({ run_in_background: false })).toBe('foreground')
    expect(await mode({ run_in_background: true })).toBe('background')
  })

  it('waits as long as its own tool is set to; a program is not moved away by itself', async () => {
    expect((await prepared('ToyEcho', { script: 'ls' }, held)).limits).toMatchObject({
      foregroundMs: 9,
      backgroundAfterMs: 7,
    })
    expect((await prepared('Code', { code: '1' }, held)).limits).toMatchObject({
      backgroundAfterMs: null,
    })
  })

  it('waits no longer than its parent is given, where that is given', async () => {
    const limits = { concurrency: null, scopeBudget: null, foregroundMs: 3, backgroundAfterMs: 2 }
    for (const name of ['ToyEcho', 'Code'] as const)
      expect((await prepared(name, {}, held, { limits })).limits).toEqual(limits)
  })

  it('takes the way its tool settles for it, and says so, and where the session opened it', async () => {
    const asked: unknown[] = []
    const openedIn = { workspace: 'w', instance: 'i' }
    const made = await prepared(
      'ToyEcho',
      { script: 'ls' },
      {
        ...held,
        courseOf: async call => {
          asked.push([call.definition.name, JSON.parse(call.effectiveArguments), call.settings])
          return { note: 'It goes the cheap way.', course: 'cheap' }
        },
      },
      { openedIn },
    )
    expect(made.course).toBe('cheap')
    expect(made.label).toMatchObject({ intent: 'run it', note: 'It goes the cheap way.', openedIn })
    expect(asked).toEqual([
      [
        'ToyEcho',
        { command: 'execute', intent: 'run it', params: { script: 'ls' } },
        new Map([
          ['backgroundAfterMs', 7],
          ['foregroundMs', 9],
        ]),
      ],
    ])
  })
})
